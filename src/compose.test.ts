// compose tests: the production wiring must fail fast on missing config and otherwise build the
// app graph. Constructing the AWS clients makes NO network calls, so this stays AWS-free (ADR-0013).
import { describe, it, expect } from 'vitest';
import { answerabilityModelArn, createFakeRouter, createProductionApp, readConfig } from './compose.js';
import { S3VectorsRetrieval } from './adapters/bedrock/s3-vectors-retrieval.js';
import { ConverseGeneration } from './adapters/bedrock/converse-generation.js';

const FULL_ENV = {
  KNOWLEDGE_BASE_ID: 'kb-1',
  EXACT_TABLE_NAME: 'exact',
  COST_TABLE_NAME: 'cost',
  FRESHNESS_TABLE_NAME: 'freshness',
  FRESHNESS_REQUIRED_SOURCES: 'gitlab,confluence',
  INDEX_WARN_AFTER_HOURS: '48',
  DAILY_CAP: '2000',
  GUARDRAIL_ID: 'gr-1',
  GUARDRAIL_VERSION: 'DRAFT',
  IO_GUARDRAIL_ID: 'gr-io',
  IO_GUARDRAIL_VERSION: '1',
  AUDIT_LOG_GROUP: '/rag/audit',
  AUDIT_LOG_STREAM: 'stream-1',
  RETRIEVAL_BACKEND: 'managed-kb',
} as NodeJS.ProcessEnv;

describe('composition root', () => {
  it('builds the fake router graph with zero AWS', () => {
    expect(createFakeRouter()).toBeDefined();
  });

  it('fails fast when a required env var is missing', () => {
    const { KNOWLEDGE_BASE_ID: _omit, ...partial } = FULL_ENV;
    expect(() => createProductionApp(partial)).toThrow(/KNOWLEDGE_BASE_ID/);
  });

  it('builds the production app graph from full env (no network)', () => {
    const app = createProductionApp(FULL_ENV);
    expect(app.router).toBeDefined();
    expect(app.auditLog).toBeDefined();
  });

  // The engine is never inferred. It used to default to 'managed-kb', which fails OPEN: that
  // adapter sends no retrievalConfiguration, so the `deprecated != true` filter silently stops
  // applying (ADR-0010 corpus governance), and the answerability judge is skipped. A dropped
  // variable would have downgraded retrieval and weakened refusal with no error and no alarm.
  it('refuses to choose a retrieval engine on the caller\'s behalf', () => {
    const { RETRIEVAL_BACKEND: _omit, ...partial } = FULL_ENV;
    expect(() => createProductionApp(partial)).toThrow(/RETRIEVAL_BACKEND/);
  });

  it('still rejects an unknown engine name', () => {
    expect(() => createProductionApp({ ...FULL_ENV, RETRIEVAL_BACKEND: 'pinecone' })).toThrow(
      /RETRIEVAL_BACKEND/,
    );
  });

  // The index age (D-75) is read per configured source. With NO sources configured there is no age
  // to report, and every response would say `updatedAt: null` on a deployment that looks healthy.
  // The production deploy script already rejects empty source lists, but that is a check in a
  // different program; the serving application refuses the configuration itself.
  it('refuses to serve the target engine with no freshness sources to enforce', () => {
    expect(() =>
      createProductionApp({ ...FULL_ENV, RETRIEVAL_BACKEND: 's3-vectors', MODEL_ARN: 'arn:aws:bedrock:eu-west-1::foundation-model/x', FRESHNESS_REQUIRED_SOURCES: '' }),
    ).toThrow(/FRESHNESS_REQUIRED_SOURCES/);
  });

  it('also refuses when the list is present but contains only separators', () => {
    expect(() =>
      createProductionApp({ ...FULL_ENV, RETRIEVAL_BACKEND: 's3-vectors', MODEL_ARN: 'arn:aws:bedrock:eu-west-1::foundation-model/x', FRESHNESS_REQUIRED_SOURCES: ' , , ' }),
    ).toThrow(/FRESHNESS_REQUIRED_SOURCES/);
  });

  it('still builds when sources are configured', () => {
    const app = createProductionApp({ ...FULL_ENV, RETRIEVAL_BACKEND: 's3-vectors', MODEL_ARN: 'arn:aws:bedrock:eu-west-1::foundation-model/x', FRESHNESS_REQUIRED_SOURCES: 'gitlab' });
    expect(app.router).toBeDefined();
  });

  it('fails fast when DAILY_CAP is not a positive integer', () => {
    expect(() => createProductionApp({ ...FULL_ENV, DAILY_CAP: 'abc' })).toThrow(/DAILY_CAP/);
    expect(() => createProductionApp({ ...FULL_ENV, DAILY_CAP: '0' })).toThrow(/DAILY_CAP/);
  });
});

// D-23's validation is one call - `resolveGenerationPromptTemplate(env.GENERATION_PROMPT_TEMPLATE)`
// - and nothing exercised it through composition. Proven on 2026-09-28 by replacing that call with
// the raw env var: the whole suite still passed. The function itself is tested; its USE was not, and
// the use is what stands between a template missing `$search_results$` and the failure D-23
// records - every grounded query refusing, because RetrieveAndGenerate returns empty
// retrievedReferences and an answer without a resolvable citation is refused.
describe('the generation-prompt guard is wired, not merely exported', () => {
  const S3V = {
    ...FULL_ENV,
    RETRIEVAL_BACKEND: 's3-vectors',
    MODEL_ARN: 'arn:aws:bedrock:eu-west-1:000000000000:inference-profile/eu.x',
  } as NodeJS.ProcessEnv;

  it('refuses a template without $search_results$ during composition', () => {
    expect(() => createProductionApp({ ...S3V, GENERATION_PROMPT_TEMPLATE: 'answer nicely' })).toThrow(
      /\$search_results\$/,
    );
  });

  it('refuses a template without $output_format_instructions$ during composition', () => {
    expect(() => createProductionApp({ ...S3V, GENERATION_PROMPT_TEMPLATE: 'use $search_results$ to answer' })).toThrow(
      /\$output_format_instructions\$/,
    );
  });

  it("still accepts 'off' and a valid template, so the escape hatch keeps working", () => {
    for (const value of ['off', 'use $search_results$ to answer. $output_format_instructions$']) {
      expect(() => createProductionApp({ ...S3V, GENERATION_PROMPT_TEMPLATE: value })).not.toThrow();
    }
  });
});

// D-104 (ticket 26): compose reads the environment only through readConfig, built from the env
// contract. Missing required -> named at cold start; unknown in env -> ignored; unlisted read -> throws.
describe('readConfig (the env contract reader)', () => {
  it('names each missing required variable at cold start', () => {
    for (const name of ['KNOWLEDGE_BASE_ID', 'DAILY_CAP', 'AUDIT_LOG_STREAM', 'RETRIEVAL_BACKEND', 'INDEX_WARN_AFTER_HOURS']) {
      const { [name]: _omit, ...partial } = FULL_ENV;
      expect(() => readConfig(partial)).toThrow(new RegExp(`missing required env var: ${name}`));
    }
  });

  it('ignores a variable the contract does not list', () => {
    expect(() => createProductionApp({ ...FULL_ENV, AWS_REGION: 'eu-west-1', SOMETHING_ELSE: 'x' })).not.toThrow();
  });

  it('refuses to read a name the contract does not list', () => {
    expect(() => readConfig(FULL_ENV).optional('MAX_AGENT_ITERATION')).toThrow(/not in contracts\/query-lambda-env/);
  });

  it('returns the contract default for an absent optional variable', () => {
    expect(readConfig(FULL_ENV).optional('GENERATION_PATH')).toBe('retrieve-and-generate');
    expect(readConfig(FULL_ENV).optional('API_PROTECTION')).toBe('none');
    expect(readConfig({ ...FULL_ENV, ANSWERABILITY_CHECK: '' }).optional('ANSWERABILITY_CHECK')).toBe('on');
  });
});

// The answerability judge is a yes/no call, so it can run on a cheaper model than generation.
describe('answerability judge model selection', () => {
  const MODEL = 'arn:aws:bedrock:eu-west-1:000000000000:inference-profile/eu.gen';
  const JUDGE = 'arn:aws:bedrock:eu-west-1:000000000000:inference-profile/eu.judge';

  it('uses ANSWERABILITY_MODEL_ARN when set', () => {
    expect(answerabilityModelArn({ MODEL_ARN: MODEL, ANSWERABILITY_MODEL_ARN: JUDGE } as NodeJS.ProcessEnv)).toBe(JUDGE);
  });

  it('falls back to MODEL_ARN when unset', () => {
    expect(answerabilityModelArn({ MODEL_ARN: MODEL } as NodeJS.ProcessEnv)).toBe(MODEL);
  });

  it('fails fast when neither is set', () => {
    expect(() => answerabilityModelArn({} as NodeJS.ProcessEnv)).toThrow(/MODEL_ARN/);
  });
});

// API protection (ADR-0020, D-95): API_PROTECTION selects the edge mode. Unset is `none` (no proxy
// secret); `secret-header` needs the secret's ARN; anything else fails at cold start.
describe('API protection mode', () => {
  it('has no proxy secret by default', () => {
    expect(createProductionApp(FULL_ENV).proxySecret).toBeUndefined();
    expect(createProductionApp({ ...FULL_ENV, API_PROTECTION: 'none' }).proxySecret).toBeUndefined();
  });

  it('wires a proxy secret reader in secret-header mode, and needs the secret ARN', () => {
    const arn = 'arn:aws:secretsmanager:eu-west-1:111122223333:secret:x';
    const app = createProductionApp({ ...FULL_ENV, API_PROTECTION: 'secret-header', API_PROTECTION_SECRET_ARN: arn });
    expect(app.proxySecret).toBeTypeOf('function');
    expect(() => createProductionApp({ ...FULL_ENV, API_PROTECTION: 'secret-header' })).toThrow(/API_PROTECTION_SECRET_ARN/);
  });

  it('fails fast on an unknown mode', () => {
    expect(() => createProductionApp({ ...FULL_ENV, API_PROTECTION: 'iam' })).toThrow(/API_PROTECTION/);
  });
});

// Ticket 16 (D-100): GENERATION_PATH selects the generation adapter on the s3-vectors engine.
// Unset is RetrieveAndGenerate, today's behaviour and the rollback; an unknown value fails at cold start.
describe('generation path switch', () => {
  const S3V = {
    ...FULL_ENV,
    RETRIEVAL_BACKEND: 's3-vectors',
    MODEL_ARN: 'arn:aws:bedrock:eu-west-1:000000000000:inference-profile/eu.x',
  } as NodeJS.ProcessEnv;
  const generationOf = (env: NodeJS.ProcessEnv): unknown =>
    (createProductionApp(env).router as unknown as { deps: { generation: unknown } }).deps.generation;

  it('keeps RetrieveAndGenerate when the switch is unset or says so', () => {
    expect(generationOf(S3V)).toBeInstanceOf(S3VectorsRetrieval);
    expect(generationOf({ ...S3V, GENERATION_PATH: 'retrieve-and-generate' })).toBeInstanceOf(S3VectorsRetrieval);
  });

  it('wires the Converse adapter when the switch says converse, with or without a reranker', () => {
    expect(generationOf({ ...S3V, GENERATION_PATH: 'converse' })).toBeInstanceOf(ConverseGeneration);
    expect(
      generationOf({ ...S3V, GENERATION_PATH: 'converse', RERANKER_MODEL_ARN: 'arn:aws:bedrock:eu-central-1::foundation-model/r' }),
    ).toBeInstanceOf(ConverseGeneration);
  });

  it('fails fast on an unknown path, and on converse with the legacy engine', () => {
    expect(() => createProductionApp({ ...S3V, GENERATION_PATH: 'invoke' })).toThrow(/GENERATION_PATH/);
    expect(() => createProductionApp({ ...FULL_ENV, GENERATION_PATH: 'converse' })).toThrow(/GENERATION_PATH/);
  });
});
