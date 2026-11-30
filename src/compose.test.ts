// The production wiring fails fast on missing config and otherwise builds the app graph.
// Constructing the AWS clients makes no network call.
import { describe, it, expect } from 'vitest';
import { createFakeRouter, createProductionApp, readConfig } from './compose.js';
import { ConverseGeneration, type ConverseGenerationConfig } from './implementations/bedrock/converse-generation.js';

const FULL_ENV = {
  KNOWLEDGE_BASE_ID: 'kb-1',
  EXACT_TABLE_NAME: 'exact',
  COST_TABLE_NAME: 'cost',
  FRESHNESS_TABLE_NAME: 'freshness',
  FEEDBACK_TABLE_NAME: 'feedback',
  CONVERSATION_TABLE_NAME: 'conversations',
  FRESHNESS_REQUIRED_SOURCES: 'gitlab,confluence',
  INDEX_WARN_AFTER_HOURS: '48',
  DAILY_CAP: '40',
  GUARDRAIL_ID: 'gr-1',
  GUARDRAIL_VERSION: 'DRAFT',
  IO_GUARDRAIL_ID: 'gr-io',
  IO_GUARDRAIL_VERSION: '1',
  AUDIT_LOG_GROUP: '/rag/audit',
  AUDIT_LOG_STREAM: 'stream-1',
  MODEL_ARN: 'arn:aws:bedrock:eu-west-1:000000000000:inference-profile/eu.x',
  // The stacks always write these; the default Converse path in mode hybrid needs them.
  VECTOR_INDEX_ARN: 'arn:aws:s3vectors:eu-west-1:111122223333:bucket/b/index/i',
  EMBEDDING_MODEL_ARN: 'arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0',
} as NodeJS.ProcessEnv;

describe('wiring file', () => {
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

  // D-206: a deployment with no source (the dev default) serves the sample corpus. The index age is
  // then unknown, and every response says so (`updatedAt: null`, `stale: true`).
  it.each([
    ['empty', ''],
    ['only separators', ' , , '],
    ['unset', undefined],
  ])('builds with no freshness source (%s)', (_label, value) => {
    const { FRESHNESS_REQUIRED_SOURCES: _omit, ...rest } = FULL_ENV;
    const env = value === undefined ? rest : { ...rest, FRESHNESS_REQUIRED_SOURCES: value };
    expect(createProductionApp(env).router).toBeDefined();
  });

  it('still builds when sources are configured', () => {
    const app = createProductionApp({ ...FULL_ENV, FRESHNESS_REQUIRED_SOURCES: 'gitlab' });
    expect(app.router).toBeDefined();
  });

  it('fails fast when DAILY_CAP is not a positive integer', () => {
    expect(() => createProductionApp({ ...FULL_ENV, DAILY_CAP: 'abc' })).toThrow(/DAILY_CAP/);
    expect(() => createProductionApp({ ...FULL_ENV, DAILY_CAP: '0' })).toThrow(/DAILY_CAP/);
  });
});

// Compose reads the environment only through readConfig, built from the env contract. Missing
// required -> named at cold start; unknown in env -> ignored; unlisted read -> throws.
describe('readConfig (the env contract reader)', () => {
  it('names each missing required variable at cold start', () => {
    // MODEL_ARN is `required-at-cold-start`: synth may omit it, the Lambda may not.
    for (const name of ['KNOWLEDGE_BASE_ID', 'DAILY_CAP', 'AUDIT_LOG_STREAM', 'INDEX_WARN_AFTER_HOURS', 'FEEDBACK_TABLE_NAME', 'MODEL_ARN', 'IO_GUARDRAIL_ID', 'IO_GUARDRAIL_VERSION']) {
      const { [name]: _omit, ...partial } = FULL_ENV;
      expect(() => readConfig(partial)).toThrow(new RegExp(`missing required env var: ${name}`));
    }
  });

  it('ignores a variable the contract does not list', () => {
    expect(() => createProductionApp({ ...FULL_ENV, AWS_REGION: 'eu-west-1', SOMETHING_ELSE: 'x' })).not.toThrow();
  });

  it('refuses to read a name the contract does not list', () => {
    // GENERATION_PATH and QUERY_DECOMPOSITION went with the RetrieveAndGenerate rollback (D-203).
    for (const removed of ['GENERATION_PATH', 'QUERY_DECOMPOSITION']) {
      expect(() => readConfig(FULL_ENV).optional(removed)).toThrow(/not in contracts\/query-lambda-env/);
    }
    expect(() => readConfig(FULL_ENV).optional('MAX_AGENT_ITERATION')).toThrow(/not in contracts\/query-lambda-env/);
  });

  it('returns the contract default for an absent optional variable', () => {
    expect(readConfig(FULL_ENV).optional('API_PROTECTION')).toBe('none');
    expect(readConfig({ ...FULL_ENV, NON_ANSWER_CHECK: '' }).optional('NON_ANSWER_CHECK')).toBe('on');
  });
});

// The non-answer check is a yes/no call, so it can run on a cheaper model than generation.
// Tested through the composed app.
describe('non-answer check model selection', () => {
  const JUDGE = 'arn:aws:bedrock:eu-west-1:000000000000:inference-profile/eu.judge';
  const judgeOf = (env: NodeJS.ProcessEnv): { config: { modelArn: string } } | undefined =>
    (createProductionApp(env).router as unknown as { deps: { answerPolicy: { nonAnswerCheck?: { config: { modelArn: string } } } } })
      .deps.answerPolicy.nonAnswerCheck;

  it('uses NON_ANSWER_CHECK_MODEL_ARN when set', () => {
    expect(judgeOf({ ...FULL_ENV, NON_ANSWER_CHECK_MODEL_ARN: JUDGE })?.config.modelArn).toBe(JUDGE);
  });

  it('falls back to MODEL_ARN when unset', () => {
    expect(judgeOf(FULL_ENV)?.config.modelArn).toBe(FULL_ENV.MODEL_ARN);
  });

  it('has no judge when NON_ANSWER_CHECK is off', () => {
    expect(judgeOf({ ...FULL_ENV, NON_ANSWER_CHECK: 'off' })).toBeUndefined();
  });

  it('fails fast when MODEL_ARN is not set', () => {
    const { MODEL_ARN: _omit, ...partial } = FULL_ENV;
    expect(() => createProductionApp(partial)).toThrow(/MODEL_ARN/);
  });
});

// API protection (ADR-0020): API_PROTECTION selects the edge mode. Unset is `none` (no proxy
// secret); `secret-header` needs the secret's ARN; anything else fails at cold start.
describe('API protection mode', () => {
  it('has no shared secret by default', () => {
    expect(createProductionApp(FULL_ENV).sharedSecret).toBeUndefined();
    expect(createProductionApp({ ...FULL_ENV, API_PROTECTION: 'none' }).sharedSecret).toBeUndefined();
  });

  it('wires a shared secret reader in secret-header mode, and needs the secret ARN', () => {
    const arn = 'arn:aws:secretsmanager:eu-west-1:111122223333:secret:x';
    const app = createProductionApp({ ...FULL_ENV, API_PROTECTION: 'secret-header', API_PROTECTION_SECRET_ARN: arn });
    expect(app.sharedSecret).toBeTypeOf('function');
    expect(() => createProductionApp({ ...FULL_ENV, API_PROTECTION: 'secret-header' })).toThrow(/API_PROTECTION_SECRET_ARN/);
  });

  it('fails fast on an unknown mode', () => {
    expect(() => createProductionApp({ ...FULL_ENV, API_PROTECTION: 'iam' })).toThrow(/API_PROTECTION/);
  });
});

// 1 generation implementation since D-203: Converse, with or without a reranker. A leftover
// GENERATION_PATH in the environment is ignored, like any variable the contract does not list.
describe('the generation implementation', () => {
  const generationOf = (env: NodeJS.ProcessEnv): unknown =>
    (createProductionApp(env).router as unknown as { deps: { generation: unknown } }).deps.generation;

  it('wires the Converse implementation, with or without a reranker', () => {
    expect(generationOf(FULL_ENV)).toBeInstanceOf(ConverseGeneration);
    expect(generationOf({ ...FULL_ENV, RERANKER_MODEL_ARN: 'arn:aws:bedrock:eu-central-1::foundation-model/r' })).toBeInstanceOf(ConverseGeneration);
    expect(generationOf({ ...FULL_ENV, GENERATION_PATH: 'retrieve-and-generate' })).toBeInstanceOf(ConverseGeneration);
  });
});

// RETRIEVAL_MODE picks the retriever on the Converse path. `semantic` leaves the KB
// Retrieve inside ConverseGeneration; `hybrid` (unset, the default) is the S3 Vectors QueryVectors retriever and needs the
// index ARN and the KB's embedding model. The input-output guardrail is applied on this path too (C3).
describe('retrieval mode switch', () => {
  const HYBRID_ENV = {
    ...FULL_ENV,
    RETRIEVAL_MODE: 'hybrid',
    VECTOR_INDEX_ARN: 'arn:aws:s3vectors:eu-west-1:111122223333:bucket/b/index/i',
    EMBEDDING_MODEL_ARN: 'arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0',
  } as NodeJS.ProcessEnv;
  const configOf = (env: NodeJS.ProcessEnv): ConverseGenerationConfig =>
    (createProductionApp(env).router as unknown as { deps: { generation: { config: ConverseGenerationConfig } } }).deps.generation.config;

  it('leaves the KB Retrieve in place when the mode is semantic', () => {
    expect(configOf({ ...FULL_ENV, RETRIEVAL_MODE: 'semantic' }).retriever).toBeUndefined();
  });

  it('wires the hybrid retriever in mode hybrid, and when the mode is unset', () => {
    expect(configOf(HYBRID_ENV).retriever).toBeTypeOf('function');
    expect(configOf(FULL_ENV).retriever).toBeTypeOf('function');
  });

  it('needs VECTOR_INDEX_ARN and EMBEDDING_MODEL_ARN in mode hybrid', () => {
    const { VECTOR_INDEX_ARN: _index, ...noIndex } = HYBRID_ENV;
    expect(() => createProductionApp(noIndex)).toThrow(/VECTOR_INDEX_ARN/);
    const { EMBEDDING_MODEL_ARN: _model, ...noModel } = HYBRID_ENV;
    expect(() => createProductionApp(noModel)).toThrow(/EMBEDDING_MODEL_ARN/);
  });

  it('fails fast on an unknown mode', () => {
    expect(() => createProductionApp({ ...HYBRID_ENV, RETRIEVAL_MODE: 'keyword' })).toThrow(/RETRIEVAL_MODE/);
  });

  it('passes the input-output guardrail to ConverseGeneration', () => {
    expect(configOf(HYBRID_ENV).inputOutputGuardrail).toEqual({ guardrailId: 'gr-io', guardrailVersion: '1' });
    expect(configOf(FULL_ENV).inputOutputGuardrail).toEqual({ guardrailId: 'gr-io', guardrailVersion: '1' });
  });
});
