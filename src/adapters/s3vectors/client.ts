// S3 Vectors client factory (D-180). Region and the one-attempt retry budget come from
// aws-client-config.ts (rule 1, ADR-0007), like every other client; compose.ts wraps it in
// deadlineAwareClient so the request deadline can cancel it.
import { S3VectorsClient } from '@aws-sdk/client-s3vectors';
import { AWS_REGION, MAX_ATTEMPTS_PER_APPLICATION_EXECUTION } from '../aws-client-config.js';

export function makeS3VectorsClient(): S3VectorsClient {
  return new S3VectorsClient({ region: AWS_REGION, maxAttempts: MAX_ATTEMPTS_PER_APPLICATION_EXECUTION });
}
