// ADR-0007 (2026-09-22 amendment): a guarded application execution must not fan out into implicit
// SDK retry attempts. The
// factories remain AWS-free to construct; these assertions inspect their configured providers.
import { describe, expect, it } from 'vitest';
import { makeBedrockAgentRuntimeClient, makeBedrockRuntimeClient } from './bedrock/client.js';
import { makeDynamoDocumentClient } from './dynamo/client.js';

describe('production AWS client retry policy', () => {
  it('uses one SDK attempt for guarded Dynamo and Bedrock work', async () => {
    expect(await makeDynamoDocumentClient().config.maxAttempts()).toBe(1);
    expect(await makeBedrockAgentRuntimeClient().config.maxAttempts()).toBe(1);
    expect(await makeBedrockRuntimeClient().config.maxAttempts()).toBe(1);
  });
});
