// compose tests: the production wiring must fail fast on missing config and otherwise build the
// app graph. Constructing the AWS clients makes NO network calls, so this stays AWS-free (ADR-0013).
import { describe, it, expect } from 'vitest';
import { answerabilityModelArn, createFakeRouter, createProductionApp } from './compose.js';

const FULL_ENV = {
  KNOWLEDGE_BASE_ID: 'kb-1',
  EXACT_TABLE_NAME: 'exact',
  COST_TABLE_NAME: 'cost',
  FRESHNESS_TABLE_NAME: 'freshness',
  FRESHNESS_REQUIRED_SOURCES: 'gitlab,confluence',
  MAX_FRESHNESS_SECONDS: '100800',
  DAILY_CAP: '2000',
  GUARDRAIL_ID: 'gr-1',
  GUARDRAIL_VERSION: 'DRAFT',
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

  // The 28-hour freshness rule is the owner's one non-negotiable safety control (D-26), and it is
  // enforced per configured source. With NO sources configured the gate's loop runs zero times and
  // returns `available` - so the rule is not merely weakened, it is absent, and nothing says so.
  // Proven by executing the adapter: [] -> {"decision":"available"}. The production deploy script
  // already rejects empty source lists, but that is a check in a different program; the serving
  // application must not answer with its own safety control switched off.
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
// the raw env var: all 504 tests still passed. The function itself is tested; its USE was not, and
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
