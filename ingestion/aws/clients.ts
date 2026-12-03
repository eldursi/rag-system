// The AWS SDK v3 clients of the control path, built once per Lambda container. The SDK reads the region and
// the credentials from the Lambda environment; no value is passed in (AGENTS.md rule 1: eu-west-1).
import { BedrockAgentClient } from '@aws-sdk/client-bedrock-agent';
import { CloudWatchClient } from '@aws-sdk/client-cloudwatch';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { SFNClient } from '@aws-sdk/client-sfn';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { SendClient } from './send-client.js';

export const dynamoDocumentClient = (): SendClient => DynamoDBDocumentClient.from(new DynamoDBClient({}));
export const stepFunctionsClient = (): SendClient => new SFNClient({});
export const bedrockAgentClient = (): SendClient => new BedrockAgentClient({});

/** Bounded: 2 attempts with short timeouts, well inside the Lambda timeout (the metric is best effort). */
export const cloudWatchClient = (): SendClient =>
  new CloudWatchClient({ maxAttempts: 2, requestHandler: { connectionTimeout: 2000, requestTimeout: 3000 } });
