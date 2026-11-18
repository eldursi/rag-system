// CloudWatch Logs client factory. AWS SDK types live ONLY in adapters (AGENTS.md rule 3). Region
// comes from aws-client-config.ts (rule 1); callers may inject their own client (tests pass a mock).
import { CloudWatchLogsClient } from '@aws-sdk/client-cloudwatch-logs';
import { AWS_REGION } from '../aws-client-config.js';

// The audit-log client. It sets no maxAttempts, so the SDK default retry policy applies.
export function makeCloudWatchLogsClient(): CloudWatchLogsClient {
  return new CloudWatchLogsClient({ region: AWS_REGION });
}
