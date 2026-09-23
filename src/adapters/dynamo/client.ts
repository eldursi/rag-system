// DynamoDB document-client factory. AWS SDK types live ONLY in adapters (invariant #2). Region is
// pinned to eu-west-1 (invariant #1); callers may inject their own client (tests pass a mock).
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

export const DYNAMO_REGION = 'eu-west-1'; // invariant #1: eu-west-1 only
// P2: an uncertain admission result must surface as typed unavailable, not be silently retried by
// the SDK. One application call therefore makes one DynamoDB transaction attempt.
export const MAX_ATTEMPTS_PER_APPLICATION_EXECUTION = 1;

// The document client auto-marshals plain JS objects, so the exact-lookup adapter never touches
// raw AttributeValue shapes.
export function makeDynamoDocumentClient(): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(new DynamoDBClient({
    region: DYNAMO_REGION,
    maxAttempts: MAX_ATTEMPTS_PER_APPLICATION_EXECUTION,
  }));
}
