# Bedrock Knowledge Base ingestion: concurrency and orchestration

Date read: 2026-11-18. All sources are AWS first-party pages unless marked. Pages were fetched through a summarising fetch tool, so quotes come from that output. Re-check the exact wording on the page before you cite it in a decision record.

## Q1. Ingestion-job concurrency: per knowledge base or per data source?

Answer: both limits exist. The stricter one for you is **1 running job per knowledge base**. The quotas are not adjustable.

Quotas page, "(Knowledge Bases)" rows (https://docs.aws.amazon.com/general/latest/gr/bedrock.html, read 2026-11-18):

| Name | Default (each supported Region) | Adjustable | Description (quoted) |
| --- | --- | --- | --- |
| Concurrent ingestion jobs per knowledge base | 1 | No | "The maximum number of ingestion jobs that can be running at the same time for a knowledge base." |
| Concurrent ingestion jobs per data source | 1 | No | "The maximum number of ingestion jobs that can be running at the same time for a data source." |
| Concurrent ingestion jobs per account | 5 | No | "The maximum number of ingestion jobs that can be running at the same time in an account." |
| StartIngestionJob requests per second | 0.1 | No | "The maximum number of StartIngestionJob API requests per second." |

Note: the page also has separate "(Managed Knowledge Bases)" rows. They were not read. Only 100,000 of 403,898 characters of the page were read, so check that part if the redesign uses a Managed KB.

Consequence: because the per-KB limit is 1, two data sources of one KB cannot run at the same time. The rate of 0.1 per second means 1 `StartIngestionJob` call per 10 seconds, per Region.

`StartIngestionJob` API reference (https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent_StartIngestionJob.html, read 2026-11-18):
- "ConflictException: There was a conflict performing an operation. HTTP Status Code: 409". The page does not say which condition raises it. That a second job on a busy KB raises it is my inference from the quota, not a documented statement.
- "ServiceQuotaExceededException: The number of requests exceeds the service quota. Resubmit your request later. HTTP Status Code: 402".
- "ThrottlingException: The number of requests exceeds the limit. Resubmit your request later. HTTP Status Code: 429".
- Success returns HTTP 202 with an `ingestionJob` and its `status`.

AWS statement about 2 data sources of one KB at the same time: no sentence says this directly. The nearest statement is the AWS ML Blog "Build and deploy an automatic sync solution for Amazon Bedrock Knowledge Bases" (2026-04-27, https://aws.amazon.com/blogs/machine-learning/build-and-deploy-an-automatic-sync-solution-for-amazon-bedrock-knowledge-bases/), which lists: "One job per knowledge base (facilitates focused processing)", "One job per data source (maintains data consistency)", "Five jobs per AWS account (helps prevent resource exhaustion)", and a rate limit of 0.1 requests per second.

Sync behaviour (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-data-source-sync-ingest.html): "Syncing is incremental, so Amazon Bedrock only processes added, modified, or deleted documents since the last sync." The job `status` is `COMPLETE` when it finishes. `GetIngestionJob` tracks it. `StopIngestionJob` stops a running job. The page gives no maximum job duration.

## Q2. How do teams orchestrate multi-source syncs today?

Findings are thin. No AWS sample was found that runs 2 data sources of one KB in parallel.

1. AWS ML Blog automatic sync solution (2026-04-27, link above). Shape: a queue plus one execution per message plus a quota check loop.
   - "Amazon Simple Queue Service (Amazon SQS) queues buffer requests to respect service quotas".
   - "AWS Step Functions orchestrate the synchronization workflow". EventBridge captures S3 changes, a Lambda writes a tracking entry and sends an SQS message, and a sync processor starts one Step Functions execution per message.
   - The quota-check step calls a Lambda function. If the quota is exceeded, the workflow waits 300 seconds and checks again.
   - "Implements retry logic and dead letter processing for failed synchronization attempts". SQS redrive: max receive count 5.
   - Not stated in the text I read: ConflictException handling, `GetIngestionJob` by name, how several data sources of one KB are handled.
2. DEV Community write-up of the same sample (secondary, https://dev.to/aws-builders/build-and-deploy-an-automatic-sync-solution-for-amazon-bedrock-knowledge-bases-4olf): a "Monitor Sync" Lambda calls `GetIngestionJob`, waits 60 seconds if the job still runs, then branches on success or failure. Secondary source, as reported by search summary.
3. AWS re:Post Knowledge Center "Automatically sync data to Amazon Bedrock" (https://repost.aws/knowledge-center/bedrock-automatically-sync-data): the fetch returned HTTP 403. The search summary says a `RunIngestionJobs` function starts and monitors jobs for every data source in a KB. Not verified.
4. AWS ML Blog "Agentic retrieval with LangChain and Amazon Bedrock Knowledge Bases" and a third-party blog (pabis.eu): both poll `GetIngestionJob` until a terminal status. Search-summary level only, not opened.
5. Community code (glama.ai copy of RAGStack-Lambda `ingestion.py`): retries `StartIngestionJob` with exponential backoff on conflict. Not AWS. Search-summary level only.

Orchestration shapes seen: queue (SQS) plus a per-job execution plus a "wait and re-check" loop (AWS blog); sequential poll (others). None uses a DynamoDB lock for this case.

## Q3. Step Functions patterns for independent branches that share one constrained resource

- Parallel state. Quote (https://docs.aws.amazon.com/step-functions/latest/dg/state-parallel.html): "If any branch fails, because of an unhandled error or by transitioning to a `Fail` state, the entire `Parallel` state is considered to have failed and all its branches are stopped." Also: "Each branch must be self-contained." Output is an array with one element per branch. `Retry` and `Catch` can sit on the Parallel state itself. To keep other branches running, catch inside each branch and return a result object. Note: "When a parallel state fails, invoked Lambda functions continue to run."
- Nested executions. Quote (https://docs.aws.amazon.com/step-functions/latest/dg/concepts-nested-workflows.html): starting executions from a Task lets you "Separate higher level workflow from lower level, task-specific workflows", "Avoid repetitive elements by calling a separate state machine multiple times", "Create a library of modular reusable workflows", and "Reduce complexity and make it easier to edit and troubleshoot state machines." Use `Retry` on `StepFunctions.ExecutionLimitExceeded`. Pass `AWS_STEP_FUNCTIONS_STARTED_BY_EXECUTION_ID` to link parent and child in the console. `startExecution.sync:2` waits and returns JSON (https://docs.aws.amazon.com/step-functions/latest/dg/connect-stepfunctions.html). The parent learns of completion "using polling and events", which needs `states:DescribeExecution` and the `events:*` permissions, or "there may be a delay".
- Size limit reason. Quote (https://docs.aws.amazon.com/step-functions/latest/dg/sfn-best-practices.html): "AWS Step Functions has a hard quota of 25,000 entries in the execution event history." The workarounds listed are Distributed Map and nested `StartExecution`. Distributed Map: "Each child workflow execution has its own, separate execution history".
- Distributed Map: quota page lists up to 10,000 parallel child executions, with standard children dispatched at up to 100 per second (https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html). It is built for large fan-out. For 2 to 5 sources it adds nothing.
- Timeouts. Quote (best practices page): if `TimeoutSeconds` is not set "for a task that waits for a `.sync` job or a `.waitForTaskToken` callback, an execution is stuck waiting for a response that will never come." Set one.
- Cost (https://aws.amazon.com/step-functions/pricing/): Standard is "$0.000025" per state transition in US East (N. Virginia), "4,000 free state transitions per month", "Step Functions counts a state transition each time a step of your workflow is executed", and retries are charged as extra transitions. The page does not state a separate fee for a child execution or a Parallel branch: they cost the transitions of their states. A `.sync` child adds the start task transition in the parent. A Wait loop costs about 3 transitions per poll (Wait, Get, Choice). A 5-minute interval over a 1-hour job is about 12 polls, or about 36 transitions, which is about $0.0009. Cost is not a deciding factor here. Distributed Map: "one state transition per iteration".
- Standard quotas relevant here: 1 year maximum execution time, 25,000 history events, 256 KiB state payload.

## Q4. Single-consumer resource from Step Functions: Wait/poll versus DynamoDB semaphore

Source: AWS Compute Blog, "Controlling concurrency in distributed systems using AWS Step Functions", 2021-04-14 (https://aws.amazon.com/blogs/compute/controlling-concurrency-in-distributed-systems-using-aws-step-functions).
- Design: "a distributed semaphore using AWS Step Functions and Amazon DynamoDB". It "uses Conditional Writes to store and manage the state of the semaphore in DynamoDB."
- Acquire: atomic increment of a lock count, plus an attribute keyed by execution ID. The condition is `currentlockcount <> :limit and attribute_not_exists(#lockownerid)`. The execution-ID check exists for idempotency, because a network error after the update but before the response could leak a lock.
- Waiting: a failed acquire is retried "at the task level and in an outer loop of logic, until it acquires a lock" (6 attempts, backoff rate 2 in the sample). So the semaphore also polls.
- Release: decrement and remove the attribute.
- Leak cleanup: an EventBridge rule on FAILED, TIMED_OUT and ABORTED status changes starts a cleanup state machine. Caveat I derive from the post: only those 3 statuses are cleaned up, and the sample needs a second state machine, a table and a rule.
- Related: AWS Public Sector blog on slow downstream systems recommends "an external store like DynamoDB as a lock" or an SQS buffer (https://aws.amazon.com/blogs/publicsector/efficient-large-scale-serverless-data-processing-for-slow-downstream-systems; search-summary level).

No AWS page was found that compares Wait loops with a lock for Bedrock ingestion in particular.

Comparison for a limit of 1 on a KB:
- Status poll (ListIngestionJobs / GetIngestionJob until no job is `STARTING` or `IN_PROGRESS`, then start): no extra infrastructure, but a race exists between the check and the start. The ConflictException is the safety net for that race.
- Lock item per KB: closes the race, and gives fairness and a leak-cleanup duty. The lock must be released on every failure path, including a job that hangs.

## Q5. Resilience guidance for Bedrock ingestion

- ThrottlingException (https://docs.aws.amazon.com/bedrock/latest/userguide/troubleshooting-api-error-codes.html): "We suggest employing AWS recommended approach of using retries with exponential backoff and random jitter for improved reliability." It links the Prescriptive Guidance retry-with-backoff pattern and the Builders' Library "Timeouts, retries and backoff with jitter". The cause is "exceeding the account quotas". The 0.1 request per second `StartIngestionJob` rate makes this likely when you start jobs in a tight loop.
- That page has no ConflictException entry.
- Idempotency: "A unique, case-sensitive identifier to ensure that the API request completes no more than one time. If this token matches a previous request, Amazon Bedrock ignores the request, but does not return an error." Length 33 to 256 characters. Use a deterministic token per sync intent (for example a UUID derived from the execution ID and the data source ID) so a retried Task state does not start a second job. The docs do not say how long a token is remembered.
- Job timeouts: the user guide and the API page give no maximum job duration. Use `TimeoutSeconds` on the polling loop or the child execution. Use `StopIngestionJob` for a hung job.
- Step Functions: retry on `StepFunctions.ExecutionLimitExceeded` for nested starts. Retries cost transitions.

## What this means for the rag-system redesign

Facts that drive the design:
1. Only 1 ingestion job can run per KB, and the quota cannot be raised. Ingestion for N sources of one KB is serial by nature, whatever the orchestration.
2. 1 `StartIngestionJob` per 10 seconds per Region, account-wide.
3. Nothing AWS documents (that I found) pins down ConflictException's trigger, so the retry must treat any ConflictException on start as "busy, wait and retry".

Recommended shape:
- Parent state machine: validate input, start 1 child per data source with `startExecution.sync:2`, collect results. Set `AWS_STEP_FUNCTIONS_STARTED_BY_EXECUTION_ID`. Gives 1 execution per source in the console, own history per source, and reuse of the child for a single-source run.
- Child state machine per source: run the export, then ingestion. Exports run in parallel across children. Nothing shared limits them.
- Ingestion step in the child: poll `ListIngestionJobs` (or the KB's last job) until no job is running, call `StartIngestionJob` with a deterministic `clientToken`, then loop Wait, `GetIngestionJob`, Choice until `COMPLETE`, `FAILED` or `STOPPED`. Use a `TimeoutSeconds` on the loop.
- Safety net: `Retry` on `ConflictException` and `ThrottlingException` with `IntervalSeconds` of at least 10, `BackoffRate` 2, jitter if available, and enough `MaxAttempts` to outlast the longest expected job. Because several children race, the retry will fire and is not an exception path.
- Child failure: `Catch` in the child and return a result object, so the parent can report per source and not abort the other sources.

Alternatives and why not:
- Single state machine with a Parallel state per source: simplest, but one history (25,000 events), no per-source execution view, and an unhandled branch failure stops all branches. Fine for 2 or 3 sources with `Catch` inside each branch. Weaker on observability and reuse.
- Distributed Map over sources: built for thousands of items. Set `MaxConcurrency` to 1 for the ingestion part only if you split it out. Adds complexity with no gain at this scale.
- DynamoDB semaphore (limit 1, per KB): removes the check-then-start race and gives ordering, but adds a table, a cleanup rule and leak risk. Reconsider if the retry creates too much churn or sources starve.
- SQS queue plus a single consumer per KB (the AWS blog shape): good if syncs are triggered by many events (S3 changes). Not needed if the parent starts everything in one run.
- Fully sequential (export then ingest per source, one by one): simplest and always correct, but loses the export overlap, so total time is the sum of all exports.

## What only a live test can settle

1. The exact error a second `StartIngestionJob` on a busy KB returns (error code, message, HTTP status), for a different data source of the same KB, and for the same data source.
2. Whether `ListIngestionJobs` shows the running job in time for the status poll to be reliable, and the status values seen (`STARTING`, `IN_PROGRESS`, `COMPLETE`, `FAILED`, `STOPPING`, `STOPPED`).
3. How long the KB stays busy after a job reaches `COMPLETE`, and whether a new job can start in the same second.
4. How long a `clientToken` suppresses a duplicate, and what the repeat call returns (same job object or an error).
5. Whether the 0.1 per second rate throttles 2 children that call `StartIngestionJob` within 10 seconds, and which error it returns.
6. Typical and worst-case job duration for your data, to size `TimeoutSeconds`, `MaxAttempts` and the Wait interval.
7. Whether the Step Functions AWS SDK integration for `bedrockagent` exposes `startIngestionJob` and `getIngestionJob` with error names that `Retry` can match (for example `BedrockAgent.ConflictException`). Not verified in this research.
8. Whether `.sync:2` parent polling delay is acceptable with your IAM setup.
9. The Managed Knowledge Base rows on the quotas page, if the redesign moves to a Managed KB.
