// The region and the retry budgets every production AWS client factory uses, so they cannot drift
// between clients.

// AGENTS.md rule 1: a misconfigured env cannot send traffic to another region.
export const AWS_REGION = 'eu-west-1';

// ADR-0007: one cost-guarded execution makes one SDK attempt on writes and model calls. A caller
// retry becomes a new, separately counted admission; hidden SDK retries must not create unseen
// model attempts or retry an uncertain counter write.
export const MAX_ATTEMPTS_PER_APPLICATION_EXECUTION = 1;

// DynamoDB reads that spend no model tokens (the kill-switch GetItem, the freshness BatchGetItem)
// are safe to retry (ADR-0007 amendment, D-138).
export const MAX_ATTEMPTS_FOR_DYNAMO_READS = 3;

// The audit write and the ops email: a duplicate log event or email is acceptable, a lost one is
// not. 3 is the SDK's standard-mode default, stated here so every budget has 1 home.
export const MAX_ATTEMPTS_FOR_AUDIT_AND_NOTIFY = 3;
