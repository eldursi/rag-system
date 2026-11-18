// DynamoDB document-client factory. AWS SDK types live ONLY in adapters (AGENTS.md rule 3).
// Region and the one-attempt retry budget come from aws-client-config.ts (rule 1, ADR-0007): an
// uncertain admission result surfaces as typed unavailable, never as a silent SDK retry. Callers
// may inject their own client (tests pass a mock).
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { AWS_REGION, MAX_ATTEMPTS_PER_APPLICATION_EXECUTION } from '../aws-client-config.js';

// The document client auto-marshals plain JS objects, so the exact-lookup adapter never touches
// raw AttributeValue shapes.
export function makeDynamoDocumentClient(): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(new DynamoDBClient({
    region: AWS_REGION,
    maxAttempts: MAX_ATTEMPTS_PER_APPLICATION_EXECUTION,
  }));
}
