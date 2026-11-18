// The TypeScript half of `contracts/retrieval-parameters.contract.json`. The Python half is
// `eval/tests/test_retrieval_parameters.py`.
//
// This asserts the SERVING path against the contract by driving the real adapter with a recording
// client, not by reading its constants: what matters is the request that leaves the process. A test
// against `DEFAULT_NUMBER_OF_RESULTS` would stay green if the builder stopped using it.
//
// Both Knowledge Base calls are covered: plain Retrieve (the Knowledge Base retrieval module, the
// base of the Converse path) and RetrieveAndGenerate (the S3 Vectors generation adapter). The
// deprecation filter is an ADR-0010 control, and a call that quietly dropped it would retrieve
// superseded documents on that path only - the kind of split the D-37 parity work exists to stop.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { RetrieveCommand, RetrieveAndGenerateCommand } from '@aws-sdk/client-bedrock-agent-runtime';
import { S3VectorsRetrieval } from './s3-vectors-retrieval.js';
import { retrieve } from './knowledge-base-retrieval.js';

const CONTRACT = JSON.parse(
  readFileSync(new URL('../../../contracts/retrieval-parameters.contract.json', import.meta.url), 'utf8'),
) as {
  's3-vectors': {
    acceptsVectorSearchConfiguration: true;
    vectorSearchConfiguration: {
      numberOfResults: number;
      filter: { notEquals: { key: string; value: boolean } };
    };
  };
  'managed-kb': { acceptsVectorSearchConfiguration: false };
};

const EXPECTED = CONTRACT['s3-vectors'].vectorSearchConfiguration;

// What a production deploy actually runs with. The adapter's DEFAULTS are only reached when nobody
// sets these, and production always does: `numberOfResults` and `suppressDeprecated` are REQUIRED
// fields of the reviewed config (infra/deployment-config.ts), flow through CDK context into the
// query Lambda's env, and are read by src/compose.ts. So a test that only exercises the defaults
// proves nothing about the deployed system - see the suite below.
const PRODUCTION = JSON.parse(
  readFileSync(new URL('../../../deployment/production.json', import.meta.url), 'utf8'),
) as { context: { numberOfResults: number; suppressDeprecated: boolean } };

const CONFIG = {
  knowledgeBaseId: 'kb-s3v',
  modelArn: 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.test-model',
} as const;

function recordingClient(response: unknown, sent: unknown[]) {
  return {
    async send(command: unknown): Promise<unknown> {
      sent.push(command);
      return response;
    },
  };
}

// The vectorSearchConfiguration actually sent, wherever the SDK command nests it.
function sentVectorSearchConfiguration(command: unknown): unknown {
  const input = (command as { input: Record<string, unknown> }).input;
  const direct = input.retrievalConfiguration as { vectorSearchConfiguration?: unknown } | undefined;
  if (direct?.vectorSearchConfiguration) return direct.vectorSearchConfiguration;
  const nested = input.retrieveAndGenerateConfiguration as
    | { knowledgeBaseConfiguration?: { retrievalConfiguration?: { vectorSearchConfiguration?: unknown } } }
    | undefined;
  return nested?.knowledgeBaseConfiguration?.retrievalConfiguration?.vectorSearchConfiguration;
}

describe('the serving path sends the parameters the eval harness scores', () => {
  it('plain Retrieve sends exactly the contract configuration', async () => {
    const sent: unknown[] = [];

    await retrieve(recordingClient({ retrievalResults: [] }, sent), CONFIG, { text: 'how do I deploy?' });

    expect(sent[0]).toBeInstanceOf(RetrieveCommand);
    expect(sentVectorSearchConfiguration(sent[0])).toEqual(EXPECTED);
  });

  it('RetrieveAndGenerate sends the same configuration', async () => {
    const sent: unknown[] = [];
    const adapter = new S3VectorsRetrieval(
      recordingClient({ output: { text: 'an answer' }, citations: [] }, sent),
      CONFIG,
    );

    await adapter.generate({ text: 'how do I deploy?' });

    expect(sent[0]).toBeInstanceOf(RetrieveAndGenerateCommand);
    expect(sentVectorSearchConfiguration(sent[0])).toEqual(EXPECTED);
  });

  it('carries the deprecation filter, which is what an unfiltered harness scored wrongly', async () => {
    const sent: unknown[] = [];

    await retrieve(recordingClient({ retrievalResults: [] }, sent), CONFIG, { text: 'q' });

    expect(sentVectorSearchConfiguration(sent[0])).toMatchObject({
      filter: EXPECTED.filter,
    });
  });

  it('the contract states the legacy engine takes no configuration, so the harness sends none', () => {
    // Pinned here as well as in Python: if someone flips this to `true` to "make the engines
    // match", the harness starts sending a block the legacy KB answers with a 400. The legacy
    // adapter deliberately sends no retrievalConfiguration at all (see bedrock-retrieval.ts).
    expect(CONTRACT['managed-kb'].acceptsVectorSearchConfiguration).toBe(false);
    expect(CONTRACT['s3-vectors'].acceptsVectorSearchConfiguration).toBe(true);
  });
});

describe('the reviewed production config matches the contract the harness scores', () => {
  // WHY THIS EXISTS. The suite above builds the adapter with no numberOfResults and no
  // suppressDeprecated, so it only ever proved the module DEFAULTS equal the contract. Production
  // sets both explicitly, so the defaults are never used there and nothing tied the deployed values
  // to the file the eval harness reads.
  //
  // That gap is not hypothetical. On 2026-09-24 deployment/production.json was changed to
  // numberOfResults 20 / suppressDeprecated false and committed by accident (a subagent's mutation
  // test swept into `git add -A` from a concurrent session). The whole suite stayed green, while the
  // harness went on scoring 12-with-filter. `suppressDeprecated: false` disables the
  // deprecated-document filter - an ADR-0010 control - in production.
  //
  // docs/14 R2 plans raising breadth to 20-40, so this WILL be edited deliberately. That is the
  // point: changing it now means changing the contract too, which drags the eval harness along
  // instead of letting it quietly measure the old system.

  it('deploys the breadth the harness scores', () => {
    expect(PRODUCTION.context.numberOfResults).toBe(EXPECTED.numberOfResults);
  });

  it('deploys with deprecation suppression ON, matching the contract filter', () => {
    // The contract carries a filter, so the config that turns filtering off contradicts it.
    expect(EXPECTED.filter).toBeDefined();
    expect(PRODUCTION.context.suppressDeprecated).toBe(true);
  });
});
