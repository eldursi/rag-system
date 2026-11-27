// 1 home per constant: each value below has 1 definition and the other files import it. This reads
// the files that could repeat the literal and fails when a copy comes back. The values themselves
// are pinned by their own tests (cost-controls, feedback-notify-synth, the hybrid index tests).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { synthRetrieval } from './support/synth.js';

const ROOT = join(import.meta.dirname, '..');
const source = (file: string) => readFileSync(join(ROOT, file), 'utf8');

// [file, literal it must not contain]: the literal now lives only in its home file.
const NO_COPY: ReadonlyArray<readonly [string, string]> = [
  // The kill-switch key: home src/adapters/dynamo/dynamo-cost-guard.ts
  ['infra/lambdas/circuit-breaker/index.ts', "'killswitch'"],
  ['infra/constructs/cost-control-construct.ts', "'killswitch'"],
  // The source union: home SyncSource in infra/constructs/sync-timing.ts
  ['infra/constructs/python-export-lambda.ts', "'gitlab' | 'confluence'"],
  // The notify daily max and key prefix: homes src/modules/serving/feedback-notify.ts, src/adapters/dynamo/dynamo-notify-cap.ts
  ['infra/constructs/feedback-notify-construct.ts', '= 25;'],
  ['infra/constructs/feedback-notify-construct.ts', "'notify-cap#"],
  // The KB text key and the index dimension: home src/adapters/s3vectors/hybrid-retrieval.ts
  // (NON_FILTERABLE_METADATA_KEYS keeps its literals: a one-way door; document-metadata-contract.test.ts
  // checks the synthesized list.)
  ['infra/constructs/s3-vectors-kb-construct.ts', "TEXT_SEARCH_KEY = 'AMAZON_BEDROCK_TEXT'"],
  ['infra/constructs/s3-vectors-kb-construct.ts', '= 1024;'],
  // The pause key: home src/adapters/dynamo/dynamo-freshness-gate.ts
  ['scripts/freshness-control.ts', "'pause' }"],
  // The Rerank Region: home RERANK_REGION in src/adapters/bedrock/client.ts
  ['infra/deployment-config.ts', "'eu-central-1'"],
  // The header names: home src/adapters/serving/lambda-handler.ts
  ['infra/constructs/query-api-construct.ts', "'x-idempotency-key'"],
  ['infra/constructs/query-api-construct.ts', "'x-rag-session-id'"],
  // The top-k default 12: home DEFAULT_NUMBER_OF_RESULTS in src/adapters/bedrock/knowledge-base-retrieval.ts
  ['src/adapters/s3vectors/hybrid-retrieval.ts', '= 12;'],
];

describe('1 home per constant', () => {
  it.each(NO_COPY)('%s does not repeat %s', (file, literal) => {
    expect(source(file)).not.toContain(literal);
  });

  it('the edge reads the idempotency header through its exported name', () => {
    expect(source('src/adapters/serving/lambda-handler.ts').match(/'x-idempotency-key'/g)).toHaveLength(1);
  });

  it('the freshness gate names the pause key once', () => {
    expect(source('src/adapters/dynamo/dynamo-freshness-gate.ts').match(/'pause'/g)).toHaveLength(1);
  });

  it('compose.ts builds 1 Bedrock runtime client and reads GENERATION_PATH-dependent settings once', () => {
    const compose = source('src/compose.ts');
    expect(compose.match(/makeBedrockRuntimeClient\(\)/g)).toHaveLength(1);
    expect(compose.match(/config\.optional\('SUPPRESS_DEPRECATED'\)/g)).toHaveLength(1);
    expect(compose.match(/optionalPositiveInt\('NUMBER_OF_RESULTS'\)/g)).toHaveLength(1);
  });

  it('the breaker gets no KILL_SWITCH_KEY env var: it imports the key', () => {
    const t = synthRetrieval({ gitlabProjects: 'team/repo-a', opsAlertEmail: 'ops@example.test' });
    const breaker = Object.entries(t.findResources('AWS::Lambda::Function')).filter(([id]) => id.includes('CircuitBreaker'));
    expect(breaker).toHaveLength(1);
    const env = (breaker[0]![1] as { Properties: { Environment: { Variables: Record<string, unknown> } } }).Properties.Environment.Variables;
    expect(env.KILL_SWITCH_KEY).toBeUndefined();
    expect(env.PARTITION_KEY_NAME).toBeUndefined();
  });
});
