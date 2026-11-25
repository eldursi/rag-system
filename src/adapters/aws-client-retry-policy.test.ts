// ADR-0007 (2026-09-22 amendment, 2026-11-25 amendment): a guarded application execution must not
// fan out into implicit SDK retry attempts on writes or model calls. Reads that spend nothing on a
// model (the kill-switch GetItem, the freshness BatchGetItem) get a separate client with 3 attempts.
// The factories remain AWS-free to construct; these assertions inspect their configured providers.
import { describe, expect, it } from 'vitest';
import { makeBedrockAgentRuntimeClient, makeBedrockRuntimeClient } from './bedrock/client.js';
import { makeDynamoDocumentClient, makeDynamoReadClient } from './dynamo/client.js';

describe('production AWS client retry policy', () => {
  it('uses one SDK attempt for guarded Dynamo writes and Bedrock work', async () => {
    expect(await makeDynamoDocumentClient().config.maxAttempts()).toBe(1);
    expect(await makeBedrockAgentRuntimeClient().config.maxAttempts()).toBe(1);
    expect(await makeBedrockRuntimeClient().config.maxAttempts()).toBe(1);
  });

  it('uses 3 SDK attempts for the Dynamo read client (kill switch, freshness)', async () => {
    expect(await makeDynamoReadClient().config.maxAttempts()).toBe(3);
  });
});
