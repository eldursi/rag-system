// CloudWatch Logs client factory. AWS SDK types live ONLY in adapters (invariant #2). Region is
// pinned to eu-west-1 (invariant #1); callers may inject their own client (tests pass a mock).
import { CloudWatchLogsClient } from '@aws-sdk/client-cloudwatch-logs';

export const CLOUDWATCH_REGION = 'eu-west-1'; // invariant #1: eu-west-1 only

export function makeCloudWatchLogsClient(): CloudWatchLogsClient {
  return new CloudWatchLogsClient({ region: CLOUDWATCH_REGION });
}
