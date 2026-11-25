// DynamoDB document-client factories. AWS SDK types live ONLY in adapters (AGENTS.md rule 3).
// Region and the retry budgets come from aws-client-config.ts (rule 1, ADR-0007): an uncertain
// admission write surfaces as typed unavailable, never as a silent SDK retry. Callers may inject
// their own client (tests pass a mock).
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { AWS_REGION, MAX_ATTEMPTS_FOR_DYNAMO_READS, MAX_ATTEMPTS_PER_APPLICATION_EXECUTION } from '../aws-client-config.js';

// The document client auto-marshals plain JS objects, so the exact-lookup adapter never touches
// raw AttributeValue shapes. 1 SDK attempt: it sends the cost-guard counter update.
export function makeDynamoDocumentClient(): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(new DynamoDBClient({
    region: AWS_REGION,
    maxAttempts: MAX_ATTEMPTS_PER_APPLICATION_EXECUTION,
  }));
}

// The read client (D-138): the kill-switch GetItem and the freshness BatchGetItem. A read is safe
// to retry, so it makes 3 SDK attempts (standard mode, full jitter). Send no write through it.
export function makeDynamoReadClient(): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(new DynamoDBClient({
    region: AWS_REGION,
    maxAttempts: MAX_ATTEMPTS_FOR_DYNAMO_READS,
  }));
}
