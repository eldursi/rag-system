// Settings every production AWS client factory shares, defined once so the region and the retry
// budget cannot drift between the Bedrock, DynamoDB and CloudWatch clients.

// AGENTS.md rule 1: a misconfigured env cannot send traffic to another region.
export const AWS_REGION = 'eu-west-1';

// ADR-0007 (2026-09-22 amendment): one cost-guarded execution makes one SDK attempt. A caller retry
// becomes a fresh, separately counted admission; hidden SDK retries must not create unseen model
// attempts or silently retry an uncertain admission write.
export const MAX_ATTEMPTS_PER_APPLICATION_EXECUTION = 1;

// ADR-0007 (2026-11-25 amendment, D-138): DynamoDB reads that spend no model tokens (the kill-switch
// GetItem, the freshness BatchGetItem) are safe to retry, so their own client makes 3 SDK attempts.
export const MAX_ATTEMPTS_FOR_DYNAMO_READS = 3;
