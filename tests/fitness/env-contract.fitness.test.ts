// Fitness: the query Lambda env is written from contracts/query-lambda-env.contract.json and read only through it (D-104).
// infra writes the variables and src/compose.ts reads them, with no compiler link between the two.
// This synthesizes the real stack and boots the real composition root with its env. A dropped
// optional variable changes behaviour silently, so the guards below name each one.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { SOURCE_LOCK } from '../../infra/constructs/sync-timing.js';
import { queryLambdaEnvironment } from '../../infra/constructs/query-api-construct.js';
import { createProductionApp } from '../../src/compose.js';
import {
  PRODUCTION_CONTEXT, asDeployedEnv, grantCovers, policyStatements, queryLambdaEnv as envOf, synthIngestion, synthRetrieval,
} from '../support/synth.js';

// The production context: the dev default omits keys (modelArn) that every production deploy sets.
const queryLambdaEnv = (overrides: Record<string, unknown> = {}): Record<string, unknown> =>
  envOf(synthRetrieval({ ...PRODUCTION_CONTEXT, ...overrides }));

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

  // `compose.ts` requires MODEL_ARN in TWO places (the generation adapter and the answerability
  // judge), while infra only sets it when the modelArn prop is present. That conditional is
  // invisible from the application side.
  it('deploys MODEL_ARN on the production context', () => {
    expect(queryLambdaEnv().MODEL_ARN, 'compose requires MODEL_ARN at cold start').toBeDefined();
  });

  // D-127: one engine, so no engine switch. The managed-KB engine and RETRIEVAL_BACKEND were removed.
  it('deploys no RETRIEVAL_BACKEND engine switch', () => {
    expect(queryLambdaEnv().RETRIEVAL_BACKEND).toBeUndefined();
  });

  // The dev default deliberately omits modelArn, and that is FINE - `parseProductionConfig`
  // refuses to build a deploy without it. Pinned so nobody "fixes" the omission by giving
  // MODEL_ARN a default: a fallback value would hide a missing production setting. The guarantee lives in the deploy gate, not in a fallback value.
  it('leaves MODEL_ARN unset on the dev default, where the deploy gate is what enforces it', () => {
    expect(envOf(synthRetrieval()).MODEL_ARN).toBeUndefined();
  });

  // Guards the direction that fails silently rather than loudly. These three change BEHAVIOUR by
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
  });

  // D-75: the stale-index threshold is configuration. The context reaches the Lambda, and a value
  // that is not a positive whole number of hours fails synth rather than cold start.
  it('deploys the indexWarnAfterHours context as INDEX_WARN_AFTER_HOURS', () => {
    expect(queryLambdaEnv({ indexWarnAfterHours: '72' }).INDEX_WARN_AFTER_HOURS).toBe('72');
    expect(() => queryLambdaEnv({ indexWarnAfterHours: '0' })).toThrow(/indexWarnAfterHours/);
  });
});

// Context `generationPath` reaches the Lambda as GENERATION_PATH, always stated (default `converse`,
// D-180; `retrieve-and-generate` is the rollback). The reranker ARN and the Rerank grant exist only when set.
describe('fitness: the generation path switch (D-100)', () => {
  const queryPolicyActions = (overrides: Record<string, unknown> = {}): string[] => {
    const json = JSON.stringify(synthRetrieval({ ...PRODUCTION_CONTEXT, ...overrides }).findResources('AWS::IAM::Policy'));
    return [...json.matchAll(/"(bedrock:[A-Za-z]+)"/g)].map((m) => m[1]!);
  };
  const RERANKER = 'arn:aws:bedrock:eu-central-1::foundation-model/test-reranker';

  // D-180 (owner, 2026-11-26): the default answer path is Converse with hybrid S3 Vectors retrieval.
  it('defaults to Converse + hybrid retrieval: no reranker variable and no Rerank grant', () => {
    const vars = queryLambdaEnv();
    expect(vars.GENERATION_PATH).toBe('converse');
    expect(vars.RETRIEVAL_MODE).toBe('hybrid');
    expect(vars.RERANKER_MODEL_ARN).toBeUndefined();
    expect(queryPolicyActions()).not.toContain('bedrock:Rerank');
  });

  // D-180: RetrieveAndGenerate stays the 1-setting rollback, and it composes.
  it('keeps RetrieveAndGenerate as the rollback through context generationPath', () => {
    const vars = queryLambdaEnv({ generationPath: 'retrieve-and-generate' });
    expect(vars.GENERATION_PATH).toBe('retrieve-and-generate');
    expect(vars.RETRIEVAL_MODE).toBeUndefined();
    expect(() => createProductionApp(asDeployedEnv(vars))).not.toThrow();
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
    const statements = policyStatements(synthRetrieval({ ...PRODUCTION_CONTEXT, generationPath: 'converse', rerankerModelArn: reranker }))
      .filter((s) => [s.Action].flat().includes('bedrock:InvokeModel'));
    expect(statements.some((s) => [s.Resource].flat().some((r) => grantCovers(r, reranker)))).toBe(true);
  });

  it('refuses an unknown path at synth', () => {
    expect(() => queryLambdaEnv({ generationPath: 'invoke' })).toThrow(/generationPath/);
  });
});

// SOURCE_LOCK is derived from the longest machine timeout plus a margin, so an expired lock means the
// holder has stopped. A hard-coded fallback on the construct prop would still compile, so this checks
// the synthesized value.
describe('fitness: the deployed lock duration is SOURCE_LOCK', () => {
  it('every exporter locks its source for exactly SOURCE_LOCK', () => {
    const template = synthIngestion(PRODUCTION_CONTEXT);
    const leased = Object.values(template.findResources('AWS::Lambda::Function')).filter(
      (fn) => (fn as any).Properties?.Environment?.Variables?.SOURCE_LEASE_SECONDS !== undefined,
    );
    // GitLab and Confluence. If this ever drops to zero the assertion below would vacuously pass.
    expect(leased.length, 'exporters that take a source lease').toBeGreaterThanOrEqual(2);
    for (const fn of leased) {
      const vars = (fn as any).Properties.Environment.Variables;
      expect(vars.SOURCE_LEASE_SECONDS).toBe(String(SOURCE_LOCK.toSeconds()));
      // Leasing is only meaningful against the control table; they are set together by contract.
      expect(vars.CONTROL_TABLE_NAME, 'lease duration without a control table').toBeDefined();
    }
  });
});

// Two directions: every contract key is deployable, and compose reads nothing unlisted.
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
    expect([...read].filter((name) => name !== 'LAMBDA_TASK_ROOT' && !CONTRACT_KEYS.includes(name))).toEqual([]);
  });

  it('the construct refuses a variable the contract does not list, and a missing required one', () => {
    const { LAMBDA_TASK_ROOT: _runtime, ...deployed } = asDeployedEnv(queryLambdaEnv());
    expect(() => queryLambdaEnvironment({ ...deployed, NOT_IN_CONTRACT: 'x' })).toThrow(/NOT_IN_CONTRACT/);
    const { DAILY_CAP: _omit, ...missing } = deployed;
    expect(() => queryLambdaEnvironment(missing)).toThrow(/DAILY_CAP/);
  });

  it('ANSWERABILITY_CHECK is settable by deploy', () => {
    expect(queryLambdaEnv({ answerabilityCheck: 'off' }).ANSWERABILITY_CHECK).toBe('off');
  });
});
