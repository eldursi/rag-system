// Every production client factory takes its retry budget from aws-client-config.ts (ADR-0007).
import { describe, expect, it } from 'vitest';
import { makeBedrockAgentRuntimeClient, makeBedrockRerankClient, makeBedrockRuntimeClient } from './bedrock/client.js';
import { makeDynamoDocumentClient, makeDynamoReadClient } from './dynamo/client.js';
import { makeS3VectorsClient } from './s3vectors/client.js';
import { makeCloudWatchLogsClient } from './cloudwatch/client.js';
import { makeSnsClient } from './sns/sns-ops-notifier.js';

describe('production AWS client retry policy', () => {
  it('uses one SDK attempt for guarded Dynamo writes and Bedrock and S3 Vectors work', async () => {
    expect(await makeDynamoDocumentClient().config.maxAttempts()).toBe(1);
    expect(await makeBedrockAgentRuntimeClient().config.maxAttempts()).toBe(1);
    expect(await makeBedrockRerankClient().config.maxAttempts()).toBe(1);
    expect(await makeBedrockRuntimeClient().config.maxAttempts()).toBe(1);
    expect(await makeS3VectorsClient().config.maxAttempts()).toBe(1);
  });

  it('uses 3 SDK attempts for the Dynamo read client, the audit log and the ops email', async () => {
    expect(await makeDynamoReadClient().config.maxAttempts()).toBe(3);
    expect(await makeCloudWatchLogsClient().config.maxAttempts()).toBe(3);
    expect(await makeSnsClient().config.maxAttempts()).toBe(3);
  });
});
