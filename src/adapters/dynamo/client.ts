// DynamoDB document-client factory. AWS SDK types live ONLY in adapters (invariant #2). Region is
// pinned to eu-west-1 (invariant #1); callers may inject their own client (tests pass a mock).
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

export const DYNAMO_REGION = 'eu-west-1'; // invariant #1: eu-west-1 only

// The document client auto-marshals plain JS objects, so the exact-lookup adapter never touches
// raw AttributeValue shapes.
export function makeDynamoDocumentClient(): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(new DynamoDBClient({ region: DYNAMO_REGION }));
}
