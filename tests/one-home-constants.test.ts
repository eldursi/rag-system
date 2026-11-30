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
  // The Spend stop key: home src/implementations/dynamo/dynamo-cost-guard.ts
  ['infra/lambdas/budget-watcher/index.ts', "'spend-stop'"],
  ['infra/constructs/cost-control-construct.ts', "'spend-stop'"],
  // The source union: home SyncSource in infra/constructs/sync-timing.ts
  ['infra/constructs/python-export-lambda.ts', "'gitlab' | 'confluence'"],
  // The notify daily max and key prefix: homes src/modules/serving/feedback-notify.ts, src/implementations/dynamo/dynamo-notify-cap.ts
  ['infra/constructs/feedback-notify-construct.ts', '= 25;'],
  ['infra/constructs/feedback-notify-construct.ts', "'notify-cap#"],
  // The KB text key and the index dimension: home src/implementations/s3vectors/hybrid-retrieval.ts
  // (NON_FILTERABLE_METADATA_KEYS keeps its literals: it cannot change in place; document-metadata-contract.test.ts
  // checks the synthesized list.)
  ['infra/constructs/s3-vectors-kb-construct.ts', "TEXT_SEARCH_KEY = 'AMAZON_BEDROCK_TEXT'"],
  ['infra/constructs/s3-vectors-kb-construct.ts', '= 1024;'],
  // The pause key: home src/implementations/dynamo/dynamo-freshness-check.ts
  ['scripts/content-pause.ts', "'content-pause' }"],
  // The Rerank Region: home RERANK_REGION in src/implementations/bedrock/client.ts
  ['infra/deployment-config.ts', "'eu-central-1'"],
  // The header names: home src/implementations/serving/lambda-handler.ts
  ['infra/constructs/query-api-construct.ts', "'x-rag-session-id'"],
  // The top-k default 12: home DEFAULT_NUMBER_OF_RESULTS in src/implementations/bedrock/knowledge-base-retrieval.ts
  ['src/implementations/s3vectors/hybrid-retrieval.ts', '= 12;'],
];

describe('1 home per constant', () => {
  it.each(NO_COPY)('%s does not repeat %s', (file, literal) => {
    expect(source(file)).not.toContain(literal);
  });

  it('the freshness check names the Content pause key once', () => {
    expect(source('src/implementations/dynamo/dynamo-freshness-check.ts').match(/'content-pause'/g)).toHaveLength(1);
  });

  it('compose.ts builds 1 Bedrock runtime client and reads the shared retrieval settings once', () => {
    const compose = source('src/compose.ts');
    expect(compose.match(/makeBedrockRuntimeClient\(\)/g)).toHaveLength(1);
    expect(compose.match(/config\.optional\('SUPPRESS_DEPRECATED'\)/g)).toHaveLength(1);
    expect(compose.match(/optionalPositiveInt\('NUMBER_OF_RESULTS'\)/g)).toHaveLength(1);
  });

  it('the Budget watcher gets no SPEND_STOP_KEY env var: it imports the key', () => {
    const t = synthRetrieval({ gitlabProjects: 'team/repo-a', opsAlertEmail: 'ops@example.test' });
    const watcher = Object.entries(t.findResources('AWS::Lambda::Function')).filter(([id]) => id.includes('BudgetWatcher'));
    expect(watcher).toHaveLength(1);
    const env = (watcher[0]![1] as { Properties: { Environment: { Variables: Record<string, unknown> } } }).Properties.Environment.Variables;
    expect(env.SPEND_STOP_KEY).toBeUndefined();
    expect(env.PARTITION_KEY_NAME).toBeUndefined();
  });
});
