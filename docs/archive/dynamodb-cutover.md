# Cut over to 3 DynamoDB tables

> **Dated record (archived 2026-12-03).** Dev used this procedure on 2026-12-02. Production was never deployed with 5 tables, so a new deployment creates the 3 tables directly and needs none of it (greenfield rule).

This procedure applies only to an existing 5-table deployment. A new deployment creates 3 tables directly.
The owner approves permanent deletion of ExactIndexTable and CostTable after the checks below.
Implementation and local verification do not execute this procedure.
Status (2026-12-03): dev already runs the 3 tables (D-268 live check). Production has no deployment yet, because the
GitLab CI pipeline has not run. So today no deployment needs this procedure.

SystemStateTable uses the existing `FreshnessTableC5DCCC22` resource and its physical name.
ConversationTable and FeedbackTable also keep their resource identities.
The final deployment must contain exactly 3 DynamoDB tables, without orphaned tables.
See [ADR-0024](../adr/0024-three-dynamodb-tables.md) and [the recovery runbook](../RUNBOOK.md).

## 1. Inventory and review

1. Confirm the account, Region, stack names and deployed revisions. Use eu-west-1.
2. Read the deployed templates, table names, deletion protection, removal policies and stack exports.
3. Record schedule states, Lambda settings, event-source mapping UUIDs and stream ARNs.
4. Record the index request queue, its DLQ and the feedback notification failure queue.
5. Compare deployed resources with the reviewed synthesis. Stop if identities differ unexpectedly.

The current synthesized table identities are:

| Stack | Logical ID | Final disposition |
|---|---|---|
| RagIngestionStack | `FreshnessTableC5DCCC22` | Keep; application name SystemStateTable |
| RagIngestionStack | `ExactIndexTable87449505` | Delete after consumers stop importing it |
| RagRetrievalStack | `CostTableD0A3FA28` | Delete after operational records are verified |
| RagRetrievalStack | `ConversationTable75C14D21` | Keep |
| RagRetrievalStack | `FeedbackTableF528636C` | Keep |

Do not recreate either stack. Their other persistent resources are outside this deletion approval.

## 2. Drain work before changing handlers

1. Disable new import schedules. Pause query and feedback traffic for the maintenance window.
2. Let existing imports finish naturally. Keep the indexing consumer enabled while their requests drain.
3. Check visible, delayed and in-flight SQS requests, consumer invocations and resulting IndexSource executions.
4. Check the index DLQ separately. Preserve unresolved requests and their original bodies and identities.
5. Do not purge either queue or redrive all messages without reviewing them.
6. Disable the indexing event-source mapping after the primary queue drains.
7. Confirm no consumer invocation, parent execution, Map child or importer invocation remains active.
8. Let Bedrock jobs finish naturally. Do not stop executions or jobs to make maintenance proceed.

Queue counts are approximate. An empty reading alone does not prove that producers or consumers have stopped.
Confirm producer executions end before checking the queue and consumer state again.
Keep schedules disabled throughout the cutover. Do not manually publish new requests during maintenance.

The indexing request keeps its 5 fields: `source`, `importId`, `snapshotCapturedAt`, `importComplete`, `partial`.
Worker input/output contracts also remain unchanged. A reviewed later DLQ replay uses the original request identity.
Normal ownership checks still decide whether that request may proceed.

Complete outstanding checkpoint repair with the existing importer before updating its code.
Wait for existing Lambda writes and claim expiry using the existing D-265 protection.

The new importer treats every key in a claim's `inFlight` list as an S3 object key. The previous importer also
wrote exact-row markers there, which start with `exact:`. The new importer cannot repair such a marker: its role
may not delete that key, so every later call of that project fails. Before you update the code, this check must
print nothing:

```bash
CORPUS_BUCKET=<the corpus bucket of RagIngestionStack>
for KEY in $(aws s3api list-objects-v2 --bucket "$CORPUS_BUCKET" --prefix ingestion-state/ \
  --query "Contents[?contains(Key,'/scopes/')].Key" --output text); do
  [ "$KEY" = None ] && continue   # no checkpoint at all
  aws s3 cp "s3://$CORPUS_BUCKET/$KEY" - | python3 -c 'import json,sys
claim = json.load(sys.stdin).get("claim") or {}
print(*[k for k in claim.get("inFlight", []) if k.startswith("exact:")], sep="\n")' | sed "s|^|$KEY: |"
done
```

A line in the output names a checkpoint with an unfinished old claim. Run the existing importer for that project
again, then repeat the check.
Do not delete checkpoint objects, saved listings, source versions or corpus prefixes.
Unresolved writes or unsupported checkpoints block cutover; they do not justify a complete reimport.

## 3. Drain pending feedback notifications

The new code removes the old notifier (`FeedbackNotifyFn` and its event source mapping). It adds the EventBridge
Pipe `FeedbackNotify` on the same table stream (D-270). The Pipe starts at `LATEST`, so it does not send a record
that the old mapping did not process.

1. Keep the existing feedback mapping enabled while pending records and batches drain.
2. Inspect iterator age, retries, errors and the notification failure queue.
3. Resolve pending notification failures through the existing runbook before the deploy.
4. Record the deploy time. A thumbs-down that the old mapping did not process sends no email. The report stays in
   `FeedbackTable`.

Keep the table stream enabled: the Pipe reads it.

DynamoDB stream records expire after 24 hours. Maintenance must fit within each pending record's remaining lifetime.
If retention becomes unsafe, resume the original processing and postpone the cutover.
The failure queue holds shard references, not a backup of all feedback payloads.
Its 14-day queue retention does not extend the stream record lifetime.

AWS documents [stream retention](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Streams.html)
and [mapping resume behaviour](https://docs.aws.amazon.com/lambda/latest/dg/services-dynamodb-eventsourcemapping.html).

## 4. Prepare the existing tables and preserve operational records

Prepare one-time updates from the deployed templates. Keep their resources, code and exports otherwise unchanged.
Do not add transition flags, dual writes or migration resources to the application.

1. Enable `ttl` on the existing FreshnessTable. Verify its physical identity remains unchanged.
2. Preserve its key schema, billing, PITR and all existing ownership, freshness and pause records.
3. Inspect deletion protection on both obsolete tables. Disable it only for these approved deletions when necessary.
4. Set their existing `DeletionPolicy` to `Delete` when production retention would otherwise leave orphaned tables.
5. Review CloudFormation change sets before executing these preparation updates.
6. Repoint the Budget watcher to SystemStateTable first, including its `spend-stop`-only IAM grant.
7. Let previous watcher invocations finish. New budget events must write only the shared table.

Do not disable the asynchronously invoked Budget watcher by setting reserved concurrency to zero.
That can discard events instead of preserving them for later processing.

Read CostTable consistently after query and notification writers stop.
Copy its `spend-stop` and `count#<date>` records through one-time operator commands.
Do not copy `notify-cap#<date>` records: D-270 removed the daily email cap.
Preserve counter values and original `ttl` values; do not reset daily usage.
Copy all remaining counter records, including the current UTC date.

Never clear an engaged target spending stop. If either stop is engaged, the target must remain engaged.
For counters, copy only absent target keys; identical existing records need no write.
Different existing counter values or unknown key families block the cutover for review.
Do not overwrite ownership, freshness or Content pause records.

Verify copied records and spending-stop enforcement before allowing CostTable deletion.
Keep a record of the verified source and destination values in the deployment review.
No additional backup infrastructure or permanent migration program is required.

## 5. Review exports and deploy consumers first

These exports must exist before deploying RetrievalStack and remain afterward:

| Existing export name | Purpose |
|---|---|
| `RagIngestionStack:ExportsOutputRefFreshnessTableC5DCCC220359D7BA` | SystemStateTable physical name |
| `RagIngestionStack:ExportsOutputFnGetAttFreshnessTableC5DCCC22Arn64C7D8E3` | SystemStateTable IAM resource |

Verify actual exports and imports before each step. Preserve all unrelated exports and their values.
The application rename must not change these historical table export names.

1. Publish the reviewed code assets using the existing deployment process.
2. Create and review a RetrievalStack CloudFormation change set without executing dependent stacks automatically.
3. Require the expected CostTable deletion and no persistent-resource replacements.
4. Execute RetrievalStack first. Query and budget components now use SystemStateTable. The Pipe replaces the old notifier.
5. Verify neither exact-table export has any remaining stack imports:
   - `RagIngestionStack:ExportsOutputRefExactIndexTable87449505EB4A6300`;
   - `RagIngestionStack:ExportsOutputFnGetAttExactIndexTable87449505Arn4992CB19`.
6. Create and review the IngestionStack change set. Require only the approved ExactIndexTable deletion.
7. Execute IngestionStack. Remove the obsolete exact exports and install importers without exact-row operations.
   This also replaces the sync machines: ImportSource and IndexSource replace ExportSource and IngestSource.

In dev, `scripts/deploy-dev.sh` deploys both stacks producer-first by default. Use `DEPLOY_STACKS` to deploy 1 stack:

```bash
DEPLOY_STACKS=RagRetrievalStack ./scripts/deploy-dev.sh <the usual --context flags> --exclusively            # preview
DEPLOY_STACKS=RagRetrievalStack ./scripts/deploy-dev.sh --deploy <the usual --context flags> --exclusively   # deploy
```

Then repeat with `DEPLOY_STACKS=RagIngestionStack`.

Do not use the normal combined producer-first deployment order for this one-time cutover.
Do not remove an export while another stack imports it.
CloudFormation uses the deployed deletion policy when removing a resource from a template.
Changing a policy only in a template that already omits the resource does not protect or delete that resource.

See [CloudFormation deletion policies](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-attribute-deletionpolicy.html).

## 6. Verify and resume

1. Confirm exactly 3 physical DynamoDB tables and no orphaned obsolete tables.
2. Confirm retained table names, ownership records, freshness, Content pause and spending stop.
3. Verify counters, feedback writes, logical conversation expiry and a cited hybrid answer.
4. Confirm checkpoints and saved pagination remain available; an unchanged import must not rewrite the corpus.
5. Confirm that the Pipe `FeedbackNotify` is `RUNNING` and that 1 test thumbs-down sends 1 email (D-270).
6. Restore the indexing mapping, query traffic and other prior settings after verification.
7. Restore schedules only when real source credentials are valid. Mock schedules remain disabled.

A rollback must not point consumers at a deleted CostTable or recreate empty control records.
Keep maintenance active if a step fails. Review the recorded state before selecting a recovery action.
