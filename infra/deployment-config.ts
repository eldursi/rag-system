// deployment-config.ts: the production deployment contract (`deployment/production.json`). It
// parses and validates the reviewed config and turns it into CDK `--context` arguments.
// Decisions: models are configuration (D-45, D-56), generation settings (D-57), API protection
// (D-63), index-age warning (D-75), generation path, reranker, guardrail tier and embedding model
// (D-104). Must not contain secrets (`assertNoSecretKeys`); only
// scripts/deploy-production.ts reaches AWS with it.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseApiProtection, type ApiProtectionMode } from './api-protection.js';
import { ACCOUNT_ID, assertEuModelArn, parseEmbeddingModelArn, parseGenerationMaxTokens, parseGenerationTemperature, parseOrigins } from './config.js';
import { RERANK_REGION } from '../src/adapters/bedrock/client.js';
import { parseGenerationPath, parseGuardrailTier, parseRetrievalMode, type GenerationPath, type GuardrailTier, type RetrievalMode } from './constructs/query-api-construct.js';

export const PRODUCTION_STACKS = ['RagIngestionStack', 'RagRetrievalStack'] as const;
const PLACEHOLDER_ACCOUNT_ID = '000000000000';
// A system-defined (`eu.`) profile or a tagged application inference profile (D-56). Destination
// regions are not visible in either ARN; the deploy-time residency check resolves them.
const MODEL_PROFILE_ARN = /^arn:aws:bedrock:eu-west-1:\d{12}:(application-)?inference-profile\/.+/;
// Bedrock Rerank exists in the EU only in eu-central-1, so a reranker may sit in any allowed region (D-100).
const RERANKER_MODEL_ARN = /^arn:aws:bedrock:([a-z0-9-]+)::foundation-model\/.+$/;
const ANOMALY_MONITOR_ARN = /^arn:aws:ce::\d{12}:anomalymonitor\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DeploymentConfig {
  readonly schemaVersion: 2;
  readonly environment: 'prod';
  readonly expectedAccountId: string;
  readonly region: 'eu-west-1';
  readonly targetStacks: readonly ['RagIngestionStack', 'RagRetrievalStack'];
  readonly context: {
    readonly modelArn: string;
    // Optional cheaper model for the yes/no answerability judge; unset = reuse modelArn.
    readonly answerabilityModelArn?: string;
    readonly dailyCap: number;
    readonly allowedOrigins: readonly string[];
    readonly gitlabProjects: readonly string[];
    readonly gitlabBaseUrl: string;
    readonly confluenceSpaces: readonly string[];
    readonly confluenceBaseUrl: string;
    readonly groundingThreshold: number;
    readonly numberOfResults: number;
    readonly suppressDeprecated: boolean;
    readonly queryDecomposition: boolean;
    readonly generationTemperature?: number;
    // Named without "tokens": the secret-key scan in assertNoSecretKeys matches that word. Emitted as
    // the generationMaxTokens CDK context.
    readonly generationMaxOutput?: number;
    readonly opsAlertEmail: string;
    // D-63: optional so existing reviewed configs stay valid; unset -> 'none'.
    readonly apiProtection?: ApiProtectionMode;
    // D-75: hours after which /query reports the index stale; unset -> 48.
    readonly indexWarnAfterHours?: number;
    // D-84: optional; unset -> the stack defaults (20 / 84 USD, D-178, member account).
    readonly dailyBudgetUsd?: number;
    readonly monthlyBudgetUsd?: number;
    readonly organizationManagementAccount?: boolean;
    // D-84 amendment: subscribe to this existing Cost Anomaly monitor instead of creating one.
    readonly anomalyMonitorArn?: string;
    // D-104 (D-99/D-100 left these to dev context): optional; unset -> the stack defaults.
    readonly generationPath?: GenerationPath;
    // D-180: the retriever on the Converse path; unset -> 'hybrid'.
    readonly retrievalMode?: RetrievalMode;
    readonly rerankerModelArn?: string;
    readonly guardrailTier?: GuardrailTier;
    // One-way door (D-22): a new embedding model replaces the Knowledge Base and needs a full re-ingest.
    readonly embeddingModelArn?: string;
  };
}

function record(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name} must be an object`);
  return value as Record<string, unknown>;
}

function string(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${name} must be a non-empty string`);
  return value.trim();
}

function strings(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string' || entry.trim() === '')) {
    throw new Error(`${name} must be an array of non-empty strings`);
  }
  return value.map((entry) => entry.trim());
}

function positiveInteger(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
  return value;
}

function unitInterval(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 1) throw new Error(`${name} must be a number in (0, 1]`);
  return value;
}

function assertExactKeys(value: Record<string, unknown>, keys: readonly string[], name: string, optional: readonly string[] = []): void {
  const unknown = Object.keys(value).filter((key) => !keys.includes(key) && !optional.includes(key));
  const missing = keys.filter((key) => !(key in value));
  if (unknown.length || missing.length) {
    throw new Error(`${name} keys must be exactly ${keys.join(', ')} (missing: ${missing.join(', ') || 'none'}; unknown: ${unknown.join(', ') || 'none'})`);
  }
}

function assertUrl(value: string, name: string): void {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error(`${name} must be an absolute https URL`); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error(`${name} must be an absolute https URL without credentials, query, or fragment`);
  }
}

function assertEmail(value: string, name: string): void {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw new Error(`${name} must be an email address`);
}

function assertNoSecretKeys(value: unknown, path = 'config'): void {
  if (!value || typeof value !== 'object') return;
  for (const [key, nested] of Object.entries(value)) {
    if (/(secret|token|password|credential|private.?key)/i.test(key)) {
      throw new Error(`${path}.${key} is forbidden: deployment configuration must not contain secrets`);
    }
    assertNoSecretKeys(nested, `${path}.${key}`);
  }
}

export function parseDeploymentConfig(value: unknown): DeploymentConfig {
  const root = record(value, 'deployment config');
  assertNoSecretKeys(root);
  assertExactKeys(root, ['schemaVersion', 'environment', 'expectedAccountId', 'region', 'targetStacks', 'context'], 'deployment config');
  if (root.schemaVersion !== 2) throw new Error('schemaVersion must be 2');
  if (root.environment !== 'prod') throw new Error('environment must be prod');
  if (root.region !== 'eu-west-1') throw new Error('region must be eu-west-1');
  const expectedAccountId = string(root.expectedAccountId, 'expectedAccountId');
  if (!ACCOUNT_ID.test(expectedAccountId)) throw new Error('expectedAccountId must be a 12-digit AWS account ID');
  const targetStacks = strings(root.targetStacks, 'targetStacks');
  if (targetStacks.length !== PRODUCTION_STACKS.length || targetStacks.some((stack, i) => stack !== PRODUCTION_STACKS[i])) {
    throw new Error(`targetStacks must be exactly ${PRODUCTION_STACKS.join(', ')} in that order`);
  }
  const context = record(root.context, 'context');
  assertExactKeys(context, [
    'modelArn', 'dailyCap', 'allowedOrigins', 'gitlabProjects', 'gitlabBaseUrl',
    'confluenceSpaces', 'confluenceBaseUrl', 'groundingThreshold',
    'numberOfResults', 'suppressDeprecated', 'queryDecomposition',
    'opsAlertEmail',
  ], 'context', ['answerabilityModelArn', 'generationTemperature', 'generationMaxOutput', 'apiProtection', 'indexWarnAfterHours',
    'dailyBudgetUsd', 'monthlyBudgetUsd', 'organizationManagementAccount', 'anomalyMonitorArn',
    'generationPath', 'retrievalMode', 'rerankerModelArn', 'guardrailTier', 'embeddingModelArn']);
  const dailyCap = positiveInteger(context.dailyCap, 'context.dailyCap');
  const allowedOrigins = strings(context.allowedOrigins, 'context.allowedOrigins');
  parseOrigins(allowedOrigins, []);
  const gitlabProjects = strings(context.gitlabProjects, 'context.gitlabProjects');
  const confluenceSpaces = strings(context.confluenceSpaces, 'context.confluenceSpaces');
  const modelArn = string(context.modelArn, 'context.modelArn');
  if (!MODEL_PROFILE_ARN.test(modelArn)) {
    throw new Error('context.modelArn must be an eu-west-1 Bedrock inference-profile or application-inference-profile ARN');
  }
  assertEuModelArn(modelArn, 'context.modelArn');
  let answerabilityModelArn: string | undefined;
  if (context.answerabilityModelArn !== undefined) {
    answerabilityModelArn = string(context.answerabilityModelArn, 'context.answerabilityModelArn');
    if (!MODEL_PROFILE_ARN.test(answerabilityModelArn)) {
      throw new Error('context.answerabilityModelArn must be an eu-west-1 Bedrock inference-profile or application-inference-profile ARN');
    }
    assertEuModelArn(answerabilityModelArn, 'context.answerabilityModelArn');
  }
  const gitlabBaseUrl = string(context.gitlabBaseUrl, 'context.gitlabBaseUrl');
  const confluenceBaseUrl = string(context.confluenceBaseUrl, 'context.confluenceBaseUrl');
  assertUrl(gitlabBaseUrl, 'context.gitlabBaseUrl');
  assertUrl(confluenceBaseUrl, 'context.confluenceBaseUrl');
  const groundingThreshold = unitInterval(context.groundingThreshold, 'context.groundingThreshold');
  const numberOfResults = positiveInteger(context.numberOfResults, 'context.numberOfResults');
  if (typeof context.suppressDeprecated !== 'boolean') throw new Error('context.suppressDeprecated must be true or false');
  if (typeof context.queryDecomposition !== 'boolean') throw new Error('context.queryDecomposition must be true or false');
  // D-57: optional so existing reviewed configs stay valid; unset -> the stack defaults (0.2 / 800).
  const generationTemperature = context.generationTemperature === undefined ? undefined : parseGenerationTemperature(context.generationTemperature);
  const generationMaxOutput = context.generationMaxOutput === undefined ? undefined : parseGenerationMaxTokens(context.generationMaxOutput);
  const apiProtection = context.apiProtection === undefined ? undefined : parseApiProtection(context.apiProtection, 'context.apiProtection');
  // D-75: optional so existing reviewed configs stay valid; unset -> the stack default (48).
  const indexWarnAfterHours = context.indexWarnAfterHours === undefined ? undefined : positiveInteger(context.indexWarnAfterHours, 'context.indexWarnAfterHours');
  // D-84: optional so existing reviewed configs stay valid.
  const dailyBudgetUsd = context.dailyBudgetUsd === undefined ? undefined : positiveInteger(context.dailyBudgetUsd, 'context.dailyBudgetUsd');
  const monthlyBudgetUsd = context.monthlyBudgetUsd === undefined ? undefined : positiveInteger(context.monthlyBudgetUsd, 'context.monthlyBudgetUsd');
  const organizationManagementAccount = context.organizationManagementAccount;
  if (organizationManagementAccount !== undefined && typeof organizationManagementAccount !== 'boolean') {
    throw new Error('context.organizationManagementAccount must be true or false');
  }
  let anomalyMonitorArn: string | undefined;
  if (context.anomalyMonitorArn !== undefined) {
    anomalyMonitorArn = string(context.anomalyMonitorArn, 'context.anomalyMonitorArn');
    if (!ANOMALY_MONITOR_ARN.test(anomalyMonitorArn)) {
      throw new Error('context.anomalyMonitorArn must look like arn:aws:ce::<12 digits>:anomalymonitor/<uuid>');
    }
  }
  // D-104: optional so existing reviewed configs stay valid.
  const generationPath = context.generationPath === undefined ? undefined : parseGenerationPath(string(context.generationPath, 'context.generationPath'));
  const retrievalMode = context.retrievalMode === undefined ? undefined : parseRetrievalMode(string(context.retrievalMode, 'context.retrievalMode'));
  const guardrailTier = context.guardrailTier === undefined ? undefined : parseGuardrailTier(string(context.guardrailTier, 'context.guardrailTier'));
  let rerankerModelArn: string | undefined;
  if (context.rerankerModelArn !== undefined) {
    rerankerModelArn = string(context.rerankerModelArn, 'context.rerankerModelArn');
    const region = RERANKER_MODEL_ARN.exec(rerankerModelArn)?.[1];
    // D-111: the Rerank client is pinned to eu-central-1 (the only EU Region with Rerank), so a
    // reranker ARN anywhere else passes review and then fails every reranked request at runtime.
    if (region !== RERANK_REGION) {
      throw new Error(`context.rerankerModelArn must be a Bedrock foundation-model ARN in ${RERANK_REGION}, the only EU Region with Rerank (D-56, D-111)`);
    }
  }
  const embeddingModelArn = context.embeddingModelArn === undefined
    ? undefined
    : parseEmbeddingModelArn(string(context.embeddingModelArn, 'context.embeddingModelArn'), 'context.embeddingModelArn');
  const opsAlertEmail = string(context.opsAlertEmail, 'context.opsAlertEmail');
  assertEmail(opsAlertEmail, 'context.opsAlertEmail');
  return {
    schemaVersion: 2,
    environment: 'prod',
    expectedAccountId,
    region: 'eu-west-1',
    targetStacks: [...PRODUCTION_STACKS],
    context: {
      modelArn, ...(answerabilityModelArn ? { answerabilityModelArn } : {}), dailyCap, allowedOrigins, gitlabProjects, gitlabBaseUrl, confluenceSpaces,
      confluenceBaseUrl, groundingThreshold, numberOfResults,
      suppressDeprecated: context.suppressDeprecated, queryDecomposition: context.queryDecomposition,
      ...(generationTemperature !== undefined ? { generationTemperature } : {}),
      ...(generationMaxOutput !== undefined ? { generationMaxOutput } : {}),
      ...(apiProtection !== undefined ? { apiProtection } : {}),
      ...(indexWarnAfterHours !== undefined ? { indexWarnAfterHours } : {}),
      ...(dailyBudgetUsd !== undefined ? { dailyBudgetUsd } : {}),
      ...(monthlyBudgetUsd !== undefined ? { monthlyBudgetUsd } : {}),
      ...(organizationManagementAccount !== undefined ? { organizationManagementAccount } : {}),
      ...(anomalyMonitorArn !== undefined ? { anomalyMonitorArn } : {}),
      ...(generationPath !== undefined ? { generationPath } : {}),
      ...(retrievalMode !== undefined ? { retrievalMode } : {}),
      ...(rerankerModelArn !== undefined ? { rerankerModelArn } : {}),
      ...(guardrailTier !== undefined ? { guardrailTier } : {}),
      ...(embeddingModelArn !== undefined ? { embeddingModelArn } : {}),
      opsAlertEmail,
    },
  };
}

export function readDeploymentConfig(path: string): { config: DeploymentConfig; sha256: string } {
  const bytes = readFileSync(path);
  let parsed: unknown;
  try { parsed = JSON.parse(bytes.toString('utf8')); } catch { throw new Error(`${path} is not valid JSON`); }
  return { config: parseDeploymentConfig(parsed), sha256: createHash('sha256').update(bytes).digest('hex') };
}

// Structural validation deliberately permits this checked-in template. The commands that can reach
// AWS call this separately, so placeholder data can never become a target by accident.
export function assertDeployableProductionConfig(config: DeploymentConfig): void {
  // Reports EVERY unconfigured field at once, not the first one: the deploy runs only in GitLab CI,
  // so one CI run must name all of them. Any single problem still fails the gate.
  const problems: string[] = [];
  if (config.expectedAccountId === PLACEHOLDER_ACCOUNT_ID) problems.push('expectedAccountId is still the destination-account placeholder');
  if (config.context.modelArn.includes('replace-me')) problems.push('context.modelArn is still a placeholder');
  // At least 1 text source (owner decision 2026-11-25). A source is configured (list and real URL),
  // unset (empty list and placeholder URL) or half-configured. Half-configured is always an error;
  // with no configured source, both are reported.
  const gitlabListed = config.context.gitlabProjects.length > 0;
  const gitlabRealUrl = !config.context.gitlabBaseUrl.includes('example.invalid');
  const confluenceListed = config.context.confluenceSpaces.length > 0;
  const confluenceRealUrl = !config.context.confluenceBaseUrl.includes('example.atlassian.net');
  const gitlabConfigured = gitlabListed && gitlabRealUrl;
  const confluenceConfigured = confluenceListed && confluenceRealUrl;
  const noSource = !gitlabConfigured && !confluenceConfigured;
  if (!gitlabConfigured && (noSource || gitlabListed || gitlabRealUrl)) {
    problems.push('GitLab text-source scope is not configured');
  }
  if (!confluenceConfigured && (noSource || confluenceListed || confluenceRealUrl)) {
    problems.push('Confluence text-source scope is not configured');
  }
  if (config.context.opsAlertEmail.endsWith('.invalid') || config.context.opsAlertEmail.includes('replace-me')) {
    problems.push('context.opsAlertEmail is still a placeholder');
  }
  if (problems.length === 0) return;
  // Single problem keeps its bare message - the common case once the config is nearly ready, and
  // what the existing tests read. Several get a counted list, so one CI run names all of them.
  if (problems.length === 1) throw new Error(problems[0]);
  throw new Error(
    `deployment configuration is not ready for production - ${problems.length} fields still need destination facts:\n` +
      problems.map((p) => `  - ${p}`).join('\n'),
  );
}

export function assertExpectedAccount(config: DeploymentConfig, actualAccountId: string): void {
  if (!ACCOUNT_ID.test(actualAccountId)) throw new Error('AWS identity response did not contain a valid account ID');
  if (actualAccountId !== config.expectedAccountId) {
    throw new Error(`AWS account mismatch: expected ${config.expectedAccountId}, got ${actualAccountId}; refusing before CDK diff/deploy`);
  }
}

export function contextArguments(config: DeploymentConfig): string[] {
  const c = config.context;
  return [
    '--context', 'env=prod',
    '--context', `modelArn=${c.modelArn}`,
    ...(c.answerabilityModelArn ? ['--context', `answerabilityModelArn=${c.answerabilityModelArn}`] : []),
    '--context', `dailyCap=${c.dailyCap}`,
    '--context', `allowedOrigins=${c.allowedOrigins.join(',')}`,
    '--context', `gitlabProjects=${c.gitlabProjects.join(',')}`,
    '--context', `gitlabBaseUrl=${c.gitlabBaseUrl}`,
    '--context', `confluenceSpaces=${c.confluenceSpaces.join(',')}`,
    '--context', `confluenceBaseUrl=${c.confluenceBaseUrl}`,
    '--context', `groundingThreshold=${c.groundingThreshold}`,
    '--context', `numberOfResults=${c.numberOfResults}`,
    '--context', `suppressDeprecated=${c.suppressDeprecated}`,
    '--context', `queryDecomposition=${c.queryDecomposition ? 'on' : 'off'}`,
    ...(c.generationTemperature !== undefined ? ['--context', `generationTemperature=${c.generationTemperature}`] : []),
    ...(c.generationMaxOutput !== undefined ? ['--context', `generationMaxTokens=${c.generationMaxOutput}`] : []),
    ...(c.apiProtection !== undefined ? ['--context', `apiProtection=${c.apiProtection}`] : []),
    ...(c.indexWarnAfterHours !== undefined ? ['--context', `indexWarnAfterHours=${c.indexWarnAfterHours}`] : []),
    ...(c.dailyBudgetUsd !== undefined ? ['--context', `dailyBudgetUsd=${c.dailyBudgetUsd}`] : []),
    ...(c.monthlyBudgetUsd !== undefined ? ['--context', `monthlyBudgetUsd=${c.monthlyBudgetUsd}`] : []),
    ...(c.organizationManagementAccount !== undefined ? ['--context', `organizationManagementAccount=${c.organizationManagementAccount}`] : []),
    ...(c.anomalyMonitorArn !== undefined ? ['--context', `anomalyMonitorArn=${c.anomalyMonitorArn}`] : []),
    ...(c.generationPath !== undefined ? ['--context', `generationPath=${c.generationPath}`] : []),
    ...(c.retrievalMode !== undefined ? ['--context', `retrievalMode=${c.retrievalMode}`] : []),
    ...(c.rerankerModelArn !== undefined ? ['--context', `rerankerModelArn=${c.rerankerModelArn}`] : []),
    ...(c.guardrailTier !== undefined ? ['--context', `guardrailTier=${c.guardrailTier}`] : []),
    ...(c.embeddingModelArn !== undefined ? ['--context', `embeddingModelArn=${c.embeddingModelArn}`] : []),
    '--context', `opsAlertEmail=${c.opsAlertEmail}`,
  ];
}
