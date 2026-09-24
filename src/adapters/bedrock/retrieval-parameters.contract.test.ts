// The TypeScript half of `contracts/retrieval-parameters.contract.json`. The Python half is
// `eval/tests/test_retrieval_parameters.py`.
//
// This asserts the SERVING path against the contract by driving the real adapter with a recording
// client, not by reading its constants: what matters is the request that leaves the process. A test
// against `DEFAULT_NUMBER_OF_RESULTS` would stay green if the builder stopped using it.
//
// Both retrieval modes are covered. The deprecation filter is an ADR-0010 control, and a mode that
// quietly dropped it would retrieve superseded documents on that path only - the kind of split the
// D-37 parity work exists to stop.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { RetrieveCommand, RetrieveAndGenerateCommand } from '@aws-sdk/client-bedrock-agent-runtime';
import { S3VectorsRetrieval } from './s3-vectors-retrieval.js';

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
  it('simple mode (Retrieve) sends exactly the contract configuration', async () => {
    const sent: unknown[] = [];
    const adapter = new S3VectorsRetrieval(recordingClient({ retrievalResults: [] }, sent), CONFIG);

    await adapter.retrieve({ text: 'how do I deploy?' }, 'simple');

    expect(sent[0]).toBeInstanceOf(RetrieveCommand);
    expect(sentVectorSearchConfiguration(sent[0])).toEqual(EXPECTED);
  });

  it('answer mode (RetrieveAndGenerate) sends the same configuration', async () => {
    const sent: unknown[] = [];
    const adapter = new S3VectorsRetrieval(
      recordingClient({ output: { text: 'an answer' }, citations: [] }, sent),
      CONFIG,
    );

    await adapter.retrieve({ text: 'how do I deploy?' }, 'answer');

    expect(sent[0]).toBeInstanceOf(RetrieveAndGenerateCommand);
    expect(sentVectorSearchConfiguration(sent[0])).toEqual(EXPECTED);
  });

  it('carries the deprecation filter, which is what an unfiltered harness scored wrongly', async () => {
    const sent: unknown[] = [];
    const adapter = new S3VectorsRetrieval(recordingClient({ retrievalResults: [] }, sent), CONFIG);

    await adapter.retrieve({ text: 'q' }, 'simple');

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
