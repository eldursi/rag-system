// Fitness: the query Lambda env is written from contracts/query-lambda-env.contract.json and read only through it (D-104, D-100).
// FITNESS (author-owned - do not weaken): the deploy-time env-var contract.
//
// `infra/constructs/query-api-construct.ts` WRITES ~15 environment variables onto the query
// Lambda. `src/compose.ts` READS them. Every name is a bare string literal on both sides, and
// there is no compiler link in either direction: `src` never imports `infra`, and `infra` refers
// to `src` only as a file PATH for esbuild. Nothing but this test makes the two agree.
//
// Why that matters more than an ordinary duplication: the failure is not symmetric.
//   - Drop a REQUIRED name (KNOWLEDGE_BASE_ID, GUARDRAIL_ID, RETRIEVAL_BACKEND, MODEL_ARN on the
//     s3-vectors engine, ...) and `createProductionApp` throws on the FIRST invocation after
//     deploy. Loud, but only in production, and only once traffic arrives.
//   - Drop an OPTIONAL one and nothing fails at all - the policy silently inverts. A missing
//     SUPPRESS_DEPRECATED leaves deprecated-document suppression ON (safe), but a missing
//     TRUSTED_ORIGINS silently disables browser access, and a missing FEEDBACK_TABLE_NAME
//     silently swaps DynamoFeedback for NoopFeedback - feedback is accepted and discarded.
//
// So this synthesises the real stack, takes the real variable names off the real Lambda, and
// boots the real composition root with them. It is the only place the two halves meet.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';
import { SYNC_MACHINE_TIMEOUT } from '../../infra/constructs/sync-workflow-construct.js';
import { queryLambdaEnvironment } from '../../infra/constructs/query-api-construct.js';
import { createProductionApp } from '../../src/compose.js';

// A PRODUCTION-SHAPED context. This matters: synthesising with CDK defaults produces a stack that
// never ships. `parseProductionConfig` (infra/deployment-config.ts) calls `assertExactKeys` over
// this exact key list and validates each one - modelArn must be an eu-west-1 inference-profile
// ARN, and so on - so a sanctioned deploy cannot omit them.
// Testing the default synth instead would report "MODEL_ARN missing" as a defect when it is
// simply a variable the dev default does not set and production always does.
//
// Keep in step with PRODUCTION_STACKS' context list in infra/deployment-config.ts.
const PRODUCTION_CONTEXT: Record<string, unknown> = {
  modelArn: 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.anthropic.test',
  dailyCap: '10',
  allowedOrigins: 'https://backstage.example.test',
  // Non-empty is load-bearing: freshnessSources derives from these two, and an empty pair makes
  // FRESHNESS_REQUIRED_SOURCES empty, which compose rejects outright on the s3-vectors engine.
  gitlabProjects: 'group/repo',
  gitlabBaseUrl: 'https://gitlab.example.test',
  confluenceSpaces: 'ENG',
  confluenceBaseUrl: 'https://example.atlassian.net',
  groundingThreshold: '0.7',
  numberOfResults: '12',
  suppressDeprecated: 'true',
  generationPromptTemplate: 'off',
  queryDecomposition: 'off',
  opsAlertEmail: 'ops@example.test',
};

// Pulls the query Lambda's environment block out of the synthesised template. Identified by
// KNOWLEDGE_BASE_ID rather than by logical id, so a construct rename does not silently make this
// test assert nothing (the /-serving UI Lambda in the same stack has its own, different block).
function queryLambdaEnv(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const app = new App({ context: { ...PRODUCTION_CONTEXT, ...overrides } });
  const ingestion = buildIngestionStack(app, false);
  const template = Template.fromStack(buildRetrievalStack(app, ingestion, false));
  const fns = Object.values(template.findResources('AWS::Lambda::Function')).filter(
    (fn) => (fn as any).Properties?.Environment?.Variables?.KNOWLEDGE_BASE_ID !== undefined,
  );
  expect(fns, 'exactly one query Lambda in RagRetrievalStack').toHaveLength(1);
  return (fns[0] as any).Properties.Environment.Variables as Record<string, unknown>;
}

// CloudFormation resolves table names, guardrail ids and log-group names at DEPLOY time, so in the
// template they are intrinsics ({"Ref": ...} / {"Fn::GetAtt": ...}), not strings. compose only
// cares that a name is PRESENT and non-empty, so substituting a placeholder for each unresolved
// value tests exactly the thing that can drift - the KEY SET - without pretending to test values.
function asDeployedEnv(vars: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(vars)) {
    out[name] = typeof value === 'string' ? value : `resolved-at-deploy-${name}`;
  }
  return out;
}

describe('fitness: the query Lambda env contract satisfies the composition root', () => {
  it('composes the production app from exactly the variables infra deploys', () => {
    const env = asDeployedEnv(queryLambdaEnv());
    // No try/catch: a throw here IS the finding, and its message names the missing variable.
    expect(() => createProductionApp(env)).not.toThrow();
  });

  // ADR-0020 (D-95): secret-header mode adds API_PROTECTION and API_PROTECTION_SECRET_ARN. Both
  // halves must agree on the names, or the Lambda fails at cold start (or, worse, serves openly).
  it('composes the production app in secret-header mode, with the proxy secret wired', () => {
    const env = asDeployedEnv(queryLambdaEnv({ apiProtection: 'secret-header' }));
    expect(createProductionApp(env).proxySecret).toBeTypeOf('function');
  });

  // The engine gate. `compose.ts` requires MODEL_ARN on the s3-vectors path in TWO places (the
  // retrieval adapter and the answerability judge), while infra only sets it when the modelArn
  // prop is present. That conditional is invisible from the application side.
  it('deploys MODEL_ARN whenever it deploys the s3-vectors engine', () => {
    const vars = queryLambdaEnv();
    expect(vars.RETRIEVAL_BACKEND, 'the production engine').toBe('s3-vectors');
    expect(vars.MODEL_ARN, 's3-vectors requires MODEL_ARN at cold start').toBeDefined();
  });

  // The dev default deliberately omits modelArn, and that is FINE - `parseProductionConfig`
  // refuses to build a deploy without it. Pinned so nobody "fixes" the omission by giving
  // MODEL_ARN a default, which is exactly the fail-open shape RETRIEVAL_BACKEND was un-defaulted
  // to avoid. The guarantee lives in the deploy gate, not in a fallback value.
  it('leaves MODEL_ARN unset on the dev default, where the deploy gate is what enforces it', () => {
    const app = new App();
    const ingestion = buildIngestionStack(app, false);
    const template = Template.fromStack(buildRetrievalStack(app, ingestion, false));
    const fns = Object.values(template.findResources('AWS::Lambda::Function')).filter(
      (fn) => (fn as any).Properties?.Environment?.Variables?.KNOWLEDGE_BASE_ID !== undefined,
    );
    expect((fns[0] as any).Properties.Environment.Variables.MODEL_ARN).toBeUndefined();
  });

  // Guards the direction that fails silently rather than loudly. These four change BEHAVIOUR by
  // their absence, so a drop is invisible: no throw, no alarm, a healthy-looking deployment.
  it('deploys every variable whose ABSENCE would silently change behaviour', () => {
    const vars = queryLambdaEnv();
    // Absent => the freshness gate has nothing to check and admits every query.
    expect(vars.FRESHNESS_REQUIRED_SOURCES, 'freshness gate needs its source list').toBeDefined();
    // Absent => requiredPositiveInt throws; present but wrong => the stale-index warning moves
    // silently. D-75 replaced the 28-hour refusal (MAX_FRESHNESS_SECONDS) with this threshold.
    expect(vars.INDEX_WARN_AFTER_HOURS, 'context indexWarnAfterHours, default 48').toBe('48');
    expect(vars.MAX_FRESHNESS_SECONDS, 'the 28-hour refusal is gone (D-75)').toBeUndefined();
    // Absent => entry.ts computes an empty allowlist and every browser request is rejected.
    expect(vars.TRUSTED_ORIGINS, 'browser access').toBe('https://backstage.example.test');
    // Absent => the application defaults, which is the fail-OPEN case compose deliberately removed.
    expect(vars.RETRIEVAL_BACKEND, 'engine must be stated, never inferred').toBeDefined();
  });

  // D-75: the stale-index threshold is configuration. The context reaches the Lambda, and a value
  // that is not a positive whole number of hours fails synth rather than cold start.
  it('deploys the indexWarnAfterHours context as INDEX_WARN_AFTER_HOURS', () => {
    expect(queryLambdaEnv({ indexWarnAfterHours: '72' }).INDEX_WARN_AFTER_HOURS).toBe('72');
    expect(() => queryLambdaEnv({ indexWarnAfterHours: '0' })).toThrow(/indexWarnAfterHours/);
  });
});

// D-100 (ticket 16): the Converse generation experiment. Context `generationPath` reaches the Lambda
// as GENERATION_PATH, always stated (default `retrieve-and-generate`, the rollback); the reranker ARN
// and the bedrock:Rerank grant exist only when the path is on. Synthesised both ways.
describe('fitness: the generation path switch (D-100)', () => {
  const queryPolicyActions = (overrides: Record<string, unknown> = {}): string[] => {
    const app = new App({ context: { ...PRODUCTION_CONTEXT, ...overrides } });
    const template = Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
    const json = JSON.stringify(template.findResources('AWS::IAM::Policy'));
    return [...json.matchAll(/"(bedrock:[A-Za-z]+)"/g)].map((m) => m[1]!);
  };
  const RERANKER = 'arn:aws:bedrock:eu-central-1::foundation-model/test-reranker';

  it('defaults to RetrieveAndGenerate: no reranker variable and no Rerank grant', () => {
    const vars = queryLambdaEnv();
    expect(vars.GENERATION_PATH).toBe('retrieve-and-generate');
    expect(vars.RERANKER_MODEL_ARN).toBeUndefined();
    expect(queryPolicyActions()).not.toContain('bedrock:Rerank');
  });

  it('turns the Converse path on with its reranker, grants, and composes', () => {
    const on = { generationPath: 'converse', rerankerModelArn: RERANKER };
    const vars = queryLambdaEnv(on);
    expect(vars).toMatchObject({ GENERATION_PATH: 'converse', RERANKER_MODEL_ARN: RERANKER });
    expect(queryPolicyActions(on)).toEqual(expect.arrayContaining(['bedrock:Retrieve', 'bedrock:InvokeModel', 'bedrock:Rerank']));
    expect(() => createProductionApp(asDeployedEnv(vars))).not.toThrow();
  });

  // D-106: Rerank also needs bedrock:InvokeModel on the reranker model, which lives in eu-central-1
  // (https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-prereq.html). An eu-west-1-only
  // foundation-model grant would make every Rerank call fail with AccessDenied.
  it('grants bedrock:InvokeModel on the eu-central-1 reranker model', () => {
    const reranker = 'arn:aws:bedrock:eu-central-1::foundation-model/cohere.rerank-v3-5:0';
    const app = new App({ context: { ...PRODUCTION_CONTEXT, generationPath: 'converse', rerankerModelArn: reranker } });
    const template = Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
    type Statement = { Action: string | string[]; Resource: unknown };
    const statements = Object.values(template.findResources('AWS::IAM::Policy'))
      .flatMap((p) => (p.Properties.PolicyDocument.Statement as Statement[]))
      .filter((s) => [s.Action].flat().includes('bedrock:InvokeModel'));
    const covers = (resource: unknown) => typeof resource === 'string'
      && new RegExp(`^${resource.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(reranker);
    expect(statements.some((s) => [s.Resource].flat().some(covers))).toBe(true);
  });

  it('refuses an unknown path at synth', () => {
    expect(() => queryLambdaEnv({ generationPath: 'invoke' })).toThrow(/generationPath/);
  });
});

// The lease duration is a DERIVED value: SOURCE_LEASE_SECONDS = SYNC_MACHINE_TIMEOUT. The lease
// must outlive the workflow's own timeout, because that is what makes "the lease expired" mean
// "the writer is dead" rather than "the writer is slow" - and handing ownership to another
// execution is only safe under the first reading.
//
// Making the constructs' `leaseSeconds` prop required removed three hard-coded `14400`s, but
// TYPES ALONE CANNOT HOLD THIS: relaxing the prop back to optional with a `?? 14400` fallback
// still compiles, because that is a widening. So the guard asserts the synthesised VALUE against
// the derivation rather than the shape of the props.
//
// What this does and does not catch, stated honestly because the first version of this comment
// overclaimed. It CANNOT detect a re-introduced literal that happens to equal the derivation
// today - `14400` is four hours, so a stale fallback and the derived value are indistinguishable
// while the timeout stays at four hours. What it DOES catch is the divergence, which is the
// failure that actually hurts: someone raises SYNC_MACHINE_TIMEOUT to six hours and a hard-coded
// 14400 stays behind, leaving a lease SHORTER than the workflow that holds it - so an expiry no
// longer proves the writer is dead and two exporters can own one source. Mutation-verified in
// exactly that combination; mutating either half alone passes, correctly.
describe('fitness: the deployed lease duration tracks the sync machine timeout', () => {
  it('every exporter leases for exactly the sync machine timeout', () => {
    const app = new App({ context: PRODUCTION_CONTEXT });
    const template = Template.fromStack(buildIngestionStack(app, false));
    const leased = Object.values(template.findResources('AWS::Lambda::Function')).filter(
      (fn) => (fn as any).Properties?.Environment?.Variables?.SOURCE_LEASE_SECONDS !== undefined,
    );
    // GitLab and Confluence. If this ever drops to zero the assertion below would vacuously pass.
    expect(leased.length, 'exporters that take a source lease').toBeGreaterThanOrEqual(2);
    for (const fn of leased) {
      const vars = (fn as any).Properties.Environment.Variables;
      expect(vars.SOURCE_LEASE_SECONDS).toBe(String(SYNC_MACHINE_TIMEOUT.toSeconds()));
      // Leasing is only meaningful against the control table; they are set together by contract.
      expect(vars.CONTROL_TABLE_NAME, 'lease duration without a control table').toBeDefined();
    }
  });
});

// D-104 (ticket 26): one env contract, `contracts/query-lambda-env.contract.json`. Infrastructure
// writes from it and the composition root reads through it, so the two halves cannot name different
// variables. Two directions: every listed key is deployable, and compose reads nothing unlisted.
describe('fitness: the query Lambda env contract file (D-104)', () => {
  const contract = JSON.parse(readFileSync(new URL('../../contracts/query-lambda-env.contract.json', import.meta.url), 'utf8')) as {
    variables: { name: string }[];
    platform: { name: string; writer: string }[];
  };
  const CONTRACT_KEYS = contract.variables.map((v) => v.name).sort();
  // Written by CDK's paramsAndSecrets option, not by this project; listed in the contract's `platform`.
  const EXTENSION_KEYS = contract.platform.filter((v) => v.writer === 'paramsAndSecrets').map((v) => v.name);

  it('the synthesised env keys, across the deploy modes, equal the contract keys', () => {
    const everyOptionOn = {
      apiProtection: 'secret-header',
      generationPath: 'converse',
      rerankerModelArn: 'arn:aws:bedrock:eu-central-1::foundation-model/test-reranker',
      answerabilityModelArn: 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.anthropic.judge',
      answerabilityCheck: 'on',
      generationTemperature: '0.2',
      generationMaxTokens: '800',
      generationPromptTemplate: 'Use $search_results$ and $output_format_instructions$.',
    };
    const deployed = new Set([...Object.keys(queryLambdaEnv()), ...Object.keys(queryLambdaEnv(everyOptionOn))]);
    expect([...deployed].filter((name) => !EXTENSION_KEYS.includes(name)).sort()).toEqual(CONTRACT_KEYS);
  });

  it('compose reads no variable outside the contract', () => {
    const read = new Set<string>();
    const vars = asDeployedEnv(queryLambdaEnv({ apiProtection: 'secret-header' }));
    const env = new Proxy(vars, {
      get: (target, name) => {
        if (typeof name === 'string') read.add(name);
        return target[name as string];
      },
    });
    createProductionApp(env);
    expect(read.size, 'the proxy saw the reads').toBeGreaterThan(0);
    expect([...read].filter((name) => !CONTRACT_KEYS.includes(name))).toEqual([]);
  });

  it('the construct refuses a variable the contract does not list, and a missing required one', () => {
    const deployed = asDeployedEnv(queryLambdaEnv());
    expect(() => queryLambdaEnvironment({ ...deployed, NOT_IN_CONTRACT: 'x' })).toThrow(/NOT_IN_CONTRACT/);
    const { DAILY_CAP: _omit, ...missing } = deployed;
    expect(() => queryLambdaEnvironment(missing)).toThrow(/DAILY_CAP/);
  });

  it('ANSWERABILITY_CHECK is settable by deploy (ticket 42 decides its future)', () => {
    expect(queryLambdaEnv({ answerabilityCheck: 'off' }).ANSWERABILITY_CHECK).toBe('off');
  });
});
