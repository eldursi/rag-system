// compose tests: the production wiring must fail fast on missing config and otherwise build the
// app graph. Constructing the AWS clients makes NO network calls, so this stays AWS-free (ADR-0013).
import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakeRouter, createProductionApp, readConfig } from './compose.js';
import { S3VectorsRetrieval } from './adapters/bedrock/s3-vectors-retrieval.js';
import { ConverseGeneration } from './adapters/bedrock/converse-generation.js';

// LAMBDA_TASK_ROOT: the Lambda package root, where generation-prompt.txt is bundled (D-129).
const FULL_ENV = {
  LAMBDA_TASK_ROOT: join(import.meta.dirname, '..', 'infra', 'prompts'),
  KNOWLEDGE_BASE_ID: 'kb-1',
  EXACT_TABLE_NAME: 'exact',
  COST_TABLE_NAME: 'cost',
  FRESHNESS_TABLE_NAME: 'freshness',
  FEEDBACK_TABLE_NAME: 'feedback',
  FRESHNESS_REQUIRED_SOURCES: 'gitlab,confluence',
  INDEX_WARN_AFTER_HOURS: '48',
  DAILY_CAP: '2000',
  GUARDRAIL_ID: 'gr-1',
  GUARDRAIL_VERSION: 'DRAFT',
  IO_GUARDRAIL_ID: 'gr-io',
  IO_GUARDRAIL_VERSION: '1',
  AUDIT_LOG_GROUP: '/rag/audit',
  AUDIT_LOG_STREAM: 'stream-1',
  MODEL_ARN: 'arn:aws:bedrock:eu-west-1:000000000000:inference-profile/eu.x',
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

  // D-127: one engine. The managed-KB engine and its RETRIEVAL_BACKEND switch were removed, so a
  // stray RETRIEVAL_BACKEND is an unlisted variable and is ignored like any other.
  it('has one engine: no RETRIEVAL_BACKEND switch', () => {
    const generationOf = (env: NodeJS.ProcessEnv): unknown =>
      (createProductionApp(env).router as unknown as { deps: { generation: unknown } }).deps.generation;
    expect(generationOf(FULL_ENV)).toBeInstanceOf(S3VectorsRetrieval);
    expect(generationOf({ ...FULL_ENV, RETRIEVAL_BACKEND: 'managed-kb' })).toBeInstanceOf(S3VectorsRetrieval);
  });

  // The index age (D-75) is read per configured source. With NO sources configured there is no age
  // to report, and every response would say `updatedAt: null` on a deployment that looks healthy.
  // The production deploy script already rejects empty source lists, but that is a check in a
  // different program; the serving application refuses the configuration itself.
  it('refuses to serve with no freshness sources to enforce', () => {
    expect(() =>
      createProductionApp({ ...FULL_ENV, FRESHNESS_REQUIRED_SOURCES: '' }),
    ).toThrow(/FRESHNESS_REQUIRED_SOURCES/);
  });

  it('also refuses when the list is present but contains only separators', () => {
    expect(() =>
      createProductionApp({ ...FULL_ENV, FRESHNESS_REQUIRED_SOURCES: ' , , ' }),
    ).toThrow(/FRESHNESS_REQUIRED_SOURCES/);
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

// D-23 / D-129: the generation prompt is the file `generation-prompt.txt` in the Lambda package root
// (LAMBDA_TASK_ROOT). Its validation is one call in composition, and nothing else exercised it through
// composition: a prompt without `$search_results$` or `$output_format_instructions$` makes every grounded
// query refuse (empty retrievedReferences). Absent file = Bedrock's default prompt.
const VALID_PROMPT = '$search_results$ $output_format_instructions$';

describe('the generation-prompt guard is wired, not merely exported', () => {
  const withPrompt = (text: string | undefined) => {
    const dir = mkdtempSync(join(tmpdir(), 'rag-compose-prompt-'));
    if (text !== undefined) writeFileSync(join(dir, 'generation-prompt.txt'), text);
    return { ...FULL_ENV, LAMBDA_TASK_ROOT: dir };
  };

  it('refuses a bundled prompt without $search_results$ during composition', () => {
    expect(() => createProductionApp(withPrompt('answer nicely'))).toThrow(/\$search_results\$/);
  });

  it('refuses a bundled prompt without $output_format_instructions$ during composition', () => {
    expect(() => createProductionApp(withPrompt('use $search_results$ to answer'))).toThrow(/\$output_format_instructions\$/);
  });

  it('accepts a valid bundled prompt', () => {
    expect(() => createProductionApp(withPrompt('use $search_results$ to answer. $output_format_instructions$'))).not.toThrow();
  });

  it('refuses a package with no prompt file', () => {
    expect(() => createProductionApp(withPrompt(undefined))).toThrow(/generation-prompt\.txt/);
  });

  it('ignores a GENERATION_PROMPT_TEMPLATE env value: the variable is gone', () => {
    expect(() => createProductionApp({ ...withPrompt(VALID_PROMPT), GENERATION_PROMPT_TEMPLATE: 'answer nicely' })).not.toThrow();
  });
});

// D-104 (ticket 26): compose reads the environment only through readConfig, built from the env
// contract. Missing required -> named at cold start; unknown in env -> ignored; unlisted read -> throws.
describe('readConfig (the env contract reader)', () => {
  it('names each missing required variable at cold start', () => {
    // FEEDBACK_TABLE_NAME: required since D-127 removed the no-op store (every stack has a feedback table).
    for (const name of ['KNOWLEDGE_BASE_ID', 'DAILY_CAP', 'AUDIT_LOG_STREAM', 'INDEX_WARN_AFTER_HOURS', 'FEEDBACK_TABLE_NAME']) {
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
// Tested through the composed app (D-127 removed a test-only copy of this fallback).
describe('answerability judge model selection', () => {
  const JUDGE = 'arn:aws:bedrock:eu-west-1:000000000000:inference-profile/eu.judge';
  const judgeOf = (env: NodeJS.ProcessEnv): { config: { modelArn: string } } | undefined =>
    (createProductionApp(env).router as unknown as { deps: { answerPolicy: { answerability?: { config: { modelArn: string } } } } })
      .deps.answerPolicy.answerability;

  it('uses ANSWERABILITY_MODEL_ARN when set', () => {
    expect(judgeOf({ ...FULL_ENV, ANSWERABILITY_MODEL_ARN: JUDGE })?.config.modelArn).toBe(JUDGE);
  });

  it('falls back to MODEL_ARN when unset', () => {
    expect(judgeOf(FULL_ENV)?.config.modelArn).toBe(FULL_ENV.MODEL_ARN);
  });

  it('has no judge when ANSWERABILITY_CHECK is off', () => {
    expect(judgeOf({ ...FULL_ENV, ANSWERABILITY_CHECK: 'off' })).toBeUndefined();
  });

  it('fails fast when MODEL_ARN is not set', () => {
    const { MODEL_ARN: _omit, ...partial } = FULL_ENV;
    expect(() => createProductionApp(partial)).toThrow(/MODEL_ARN/);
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

// Ticket 16 (D-100): GENERATION_PATH selects the generation adapter.
// Unset is RetrieveAndGenerate, today's behaviour and the rollback; an unknown value fails at cold start.
describe('generation path switch', () => {
  const generationOf = (env: NodeJS.ProcessEnv): unknown =>
    (createProductionApp(env).router as unknown as { deps: { generation: unknown } }).deps.generation;

  it('keeps RetrieveAndGenerate when the switch is unset or says so', () => {
    expect(generationOf(FULL_ENV)).toBeInstanceOf(S3VectorsRetrieval);
    expect(generationOf({ ...FULL_ENV, GENERATION_PATH: 'retrieve-and-generate' })).toBeInstanceOf(S3VectorsRetrieval);
  });

  it('wires the Converse adapter when the switch says converse, with or without a reranker', () => {
    expect(generationOf({ ...FULL_ENV, GENERATION_PATH: 'converse' })).toBeInstanceOf(ConverseGeneration);
    expect(
      generationOf({ ...FULL_ENV, GENERATION_PATH: 'converse', RERANKER_MODEL_ARN: 'arn:aws:bedrock:eu-central-1::foundation-model/r' }),
    ).toBeInstanceOf(ConverseGeneration);
  });

  it('fails fast on an unknown path', () => {
    expect(() => createProductionApp({ ...FULL_ENV, GENERATION_PATH: 'invoke' })).toThrow(/GENERATION_PATH/);
  });
});
