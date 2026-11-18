#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { contextArguments, assertDeployableProductionConfig, assertExpectedAccount, readDeploymentConfig, type DeploymentConfig } from '../infra/deployment-config.js';
import { awsCliInferenceProfileResolver, checkModelResidency, residencyReport } from '../infra/model-residency.js';

type Command = 'validate' | 'review' | 'deploy';
export interface ReviewArtifact { readonly version: 1; readonly revision: string; readonly configSha256: string; readonly accountId: string; readonly targetStacks: readonly string[]; }

function usage(): never {
  throw new Error('Usage: deploy-production.ts <validate|review|deploy> --config <path> [--review-output <path>|--review-input <path>]');
}

export function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error(`${name} requires a value`);
  return args[index + 1];
}

function revision(): string {
  const value = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (!/^[0-9a-f]{40}$/.test(value)) throw new Error('could not determine the checked-out git revision');
  return value;
}

function assertedAccountId(region: string): string {
  let output: string;
  try { output = execFileSync('aws', ['sts', 'get-caller-identity', '--region', region, '--output', 'json'], { encoding: 'utf8' }); } catch {
    throw new Error('AWS identity is not resolvable; refusing before CDK can change anything');
  }
  let account: unknown;
  try { account = JSON.parse(output).Account; } catch { throw new Error('AWS identity response was not valid JSON'); }
  if (typeof account !== 'string' || !/^\d{12}$/.test(account)) throw new Error('AWS identity response did not contain a valid account ID');
  return account;
}

function assertIdentity(config: DeploymentConfig): void {
  const actual = assertedAccountId(config.region);
  assertExpectedAccount(config, actual);
}

function writeReview(path: string, artifact: ReviewArtifact): void {
  writeFileSync(path, `${JSON.stringify(artifact, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
}

export function readReview(path: string): ReviewArtifact {
  let value: unknown;
  try { value = JSON.parse(readFileSync(path, 'utf8')); } catch { throw new Error(`${path} is not a valid review artifact`); }
  if (!value || typeof value !== 'object') throw new Error(`${path} is not a review artifact`);
  const artifact = value as Partial<ReviewArtifact>;
  if (artifact.version !== 1 || typeof artifact.revision !== 'string' || typeof artifact.configSha256 !== 'string' ||
    typeof artifact.accountId !== 'string' || !Array.isArray(artifact.targetStacks)) throw new Error(`${path} has an unsupported review artifact shape`);
  return artifact as ReviewArtifact;
}

export function assertReviewed(artifact: ReviewArtifact, configSha256: string, config: DeploymentConfig): void {
  if (artifact.revision !== revision()) throw new Error('review artifact was created for a different git revision');
  if (artifact.configSha256 !== configSha256) throw new Error('review artifact was created for different deployment configuration');
  if (artifact.accountId !== config.expectedAccountId || artifact.targetStacks.join(',') !== config.targetStacks.join(',')) {
    throw new Error('review artifact target does not match deployment configuration');
  }
}

// D-56: resolve every model ARN and refuse any destination region outside the allowed set,
// before CDK runs. Prints each model's destination regions for the reviewer.
function assertModelResidency(config: DeploymentConfig): void {
  const c = config.context;
  const models = [
    { name: 'modelArn', arn: c.modelArn },
    ...(c.answerabilityModelArn ? [{ name: 'answerabilityModelArn', arn: c.answerabilityModelArn }] : []),
  ];
  console.log(residencyReport(checkModelResidency(models, awsCliInferenceProfileResolver(config.region))));
}

function runCdk(command: 'diff' | 'deploy', config: DeploymentConfig): void {
  const args = ['cdk', command, ...config.targetStacks, ...contextArguments(config)];
  if (command === 'deploy') args.push('--require-approval', 'never'); // GitLab's protected manual job is the approval gate.
  execFileSync('pnpm', ['exec', ...args], { stdio: 'inherit' });
}

export function main(args: string[]): void {
  const command = args[0] as Command | undefined;
  if (!command || !['validate', 'review', 'deploy'].includes(command)) usage();
  // Refuse the thing that can be refused for free, FIRST. This check used to sit after config
  // validation and an `aws sts get-caller-identity` call, so running `deploy` outside CI reached
  // out to AWS before declining. Harmless (the call is read-only) but backwards: a gate that needs
  // nothing should never queue behind one that needs credentials, and putting it here also makes
  // it reachable in a test without a valid config or an AWS session.
  if (command === 'deploy' && process.env.GITLAB_CI !== 'true') {
    throw new Error('production deploy is GitLab CI only');
  }
  const configPath = option(args, '--config');
  if (!configPath) usage();
  const { config, sha256 } = readDeploymentConfig(resolve(configPath));
  if (command === 'validate') {
    console.log(`Deployment configuration is structurally valid (sha256 ${sha256}).`);
    console.log('Operational placeholders are intentionally rejected by review/deploy until destination facts are supplied.');
    return;
  }
  assertDeployableProductionConfig(config);
  assertIdentity(config);
  if (command === 'review') {
    const reviewOutput = option(args, '--review-output');
    if (!reviewOutput) usage();
    assertModelResidency(config);
    runCdk('diff', config);
    writeReview(resolve(reviewOutput), { version: 1, revision: revision(), configSha256: sha256, accountId: config.expectedAccountId, targetStacks: config.targetStacks });
    return;
  }
  const reviewInput = option(args, '--review-input');
  if (!reviewInput) usage();
  assertReviewed(readReview(resolve(reviewInput)), sha256, config);
  runCdk('deploy', config);
}

// Run only when this file IS the entry point.
//
// It used to call main() unconditionally at import time, which made the most production-critical
// script in the repo untestable by construction: importing it to exercise a refusal would instead
// execute a deploy command. That is why none of the refusals below had a test - not because they
// were judged low risk, but because there was no way to reach them.
//
// `pnpm run deploy:*` passes the script path as argv[1], so comparing the resolved file URL keeps
// every existing invocation working; a test importing the module matches nothing and runs nothing.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    // An operator meets this script mid-deploy, and every refusal above is a safety property: the
    // CI-only gate, the account check, the review-artifact match, the placeholder rejection. Thrown
    // uncaught, Node prints a source excerpt and six stack frames around the one line that says what
    // to do - so the actionable part is the easiest part to miss, exactly when it matters most.
    // main() still THROWS, which is what the tests assert against; only the CLI surface is quiet.
    console.error(error instanceof Error ? error.message : String(error));
    // exitCode, not exit(): exit() can truncate a pending stdout write (runCdk streams through it).
    process.exitCode = 1;
  }
}
