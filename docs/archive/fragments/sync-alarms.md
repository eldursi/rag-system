> **Archived 2026-11-18 (D-110).** Historical record: an unfiled decision draft from 2026-09-23. It was never added to the decision log, and the `D-36` it proposes now names another decision. Current facts: docs/decision-log.md, `tests/fitness/sync-alarms.fitness.test.ts`.

# Fragment: proposed decision-log entry + board row (sync alarms)

Not under `docs/` on purpose: MkDocs builds `--strict` and fails on an unlisted page. The owner of
`docs/decision-log.md` / `docs/PROJECT-PLAN.md` should paste these in. Next free number at the time
of writing is **D-36** (D-35 is the current maximum); renumber if another slice landed first.

---

## Proposed `docs/decision-log.md` entry

<a id="d-36"></a>
### D-36 🟢 The 28-hour fail-closed rule is backed by alarms that can actually fire *(2026-09-23, F5)*

The 28-hour freshness rule ([[D-26]]) withholds answering with **no operator escape hatch**, so the
alarms are the only thing standing between a quiet sync failure and an outage discovered by users.
Three of them could not fire.

**The two export DLQ alarms were dead resources.** A Lambda `deadLetterQueue` receives
**asynchronous** invocation failures only. In `RagIngestionStack` there is no asynchronous invoker:
the sync workflow calls each exporter **synchronously** (`LambdaInvoke`), and both text exporters
are created with `scheduleEnabled: false`, so the EventBridge rule that would invoke them
asynchronously is DISABLED in every configuration. The queues had no writer, and an alarm on an
unwritable queue reads as coverage while being decoration. The alarm now watches the Lambda
**`Errors`** metric, which moves for a failed invocation whatever the invocation type. The DLQ and
the Lambda `DeadLetterConfig` **stay** - they are correct the moment any async path exists (the
legacy `RagStack` does enable these schedules) and a fitness test pins them - so only the alarm's
metric and its construct ID change (`DlqAlarm` → `ExportErrorsAlarm`; alarms are stateless, so the
replacement costs nothing, unlike the DLQ/log group whose IDs the helper still pins).

**`metricFailed()` is `ExecutionsFailed` and nothing else.** `ExecutionsTimedOut` and
`ExecutionsAborted` are separate metrics. The first matters most: the machine timeout is 4 hours and
a **top-level Step Functions timeout is not catchable by in-machine catchers**, so a 4-hour hang
raised no `SnsPublish`, left `ExecutionsFailed` at zero, and alerted nobody at all. Both now have
their own alarm.

**The alarm that matters most is on watermark freshness, and it could not be built the obvious
way.** An incomplete export **succeeds** - the branch routes `NotifyIncomplete → release →
onSuccess → Succeed` - so `ExecutionsFailed` stays at zero through exactly the outcome that
withholds the watermark and closes answering 28 hours later. The watermark is a DynamoDB item and a
**CloudWatch alarm cannot read an item**, so the workflow now publishes a heartbeat metric
(`RagIngestion/Sync` / `SourceWatermarkUpdated`, dimension `Source`) from a `cloudwatch:PutMetricData`
`CallAwsService` task on the verified-fresh path, and the alarm watches its **silence**:
`SUM < 1` over **26 hours** (2-hour period × 13) with `TreatMissingData.BREACHING`. One alarm then
covers failure, timeout, abort, incomplete export **and** "EventBridge never fired the rule" - the
last of which no state-machine metric can ever see. 26 hours exceeds the 24-hour cadence plus a full
4-hour timeout and still lands inside the 28-hour cut-off, so ops is paged *before* answering closes.
It is expressed as 2 h × 13 rather than one 26 h period because CloudWatch caps an alarm's total
evaluation range at 7 days **and at one day when the period is under an hour**
([`PutMetricAlarm`, `Period`](https://docs.aws.amazon.com/AmazonCloudWatch/latest/APIReference/API_PutMetricAlarm.html)).

`TreatMissingData.BREACHING` is the load-bearing argument and the easiest thing to get wrong:
`ops-alarm.ts` defaults `treatMissingData` to `NOT_BREACHING`, which is right for the error-count
alarms that dominate these stacks and exactly wrong for a heartbeat - the alarm designed to catch a
silent failure would itself sit in `OK` through the silence. The override is asserted against the
**synthesized template**, not the CDK call. Its price is a deliberate `ALARM` on a fresh stack until
the first sync completes, which is the correct reading: before the first successful sync there is no
fresh evidence.

The heartbeat is published **before** the watermark `PutItem`, not after. Fail-closed first: if the
heartbeat cannot be published, the branch fails and no watermark is written, rather than recording
freshness no alarm can observe. It also keeps `MarkFresh`'s immediate successor the one shared
release both watermark outcomes reach, which an author-owned fitness test pins. The ordering costs
nothing for the silent failures the alarm exists for - none of them reach that state - and trades
only the reverse case (heartbeat published, `PutItem` then fails), which is **loud**: `MarkFresh`
catches to `NotifyFailure` and the execution fails, so `SyncFailedExecutionsAlarm` pages immediately
instead of 26 hours later. A retry on the publish keeps a transient CloudWatch throttle from costing
a night's watermark; duplicate datapoints are harmless, since the alarm only asks whether the sum is
at least 1.

**The EventBridge `SfnStateMachine` target had no DLQ and no retry policy.** If EventBridge cannot
start the machine there is no execution to fail, time out or abort, so every alarm above is blind.
AWS documents that for errors from missing permissions, a target that no longer exists, or a target
that cannot be found, there are **no retry attempts** and the event goes straight to the target DLQ
([EventBridge DLQ docs](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-rule-dlq.html)) -
the likeliest first-deploy failure. The target now has a DLQ, a retry policy (2 attempts within an
hour; retries only help the transient class, and a missed night is caught by the freshness alarm
anyway), and an alarm on the DLQ's depth, because a DLQ nobody alarms on is worth nothing. CDK
attaches the `events.amazonaws.com` / `sqs:SendMessage` resource policy for a same-account queue;
AWS only does that automatically for the console, not for the `PutTargets` path CloudFormation uses,
and the synthesized `AWS::SQS::QueuePolicy` is asserted.

Every assertion reads the synthesized CloudFormation, and all nine mutations (DLQ-depth metric
restored, each execution alarm reverted, heartbeat skipped, `BREACHING` dropped, window shrunk to
24 h, target DLQ dropped, retry policy dropped, DLQ alarm dropped) were confirmed to turn the suite
red. Runtime behaviour is synth-verified only - `[VERIFY]` at the first live run: that the
`cloudwatch:putMetricData` aws-sdk integration accepts this PascalCase `MetricData` shape, and that
the heartbeat/alarm pair actually transitions on a real sync.

**Rejected:** *deleting the export DLQ+alarm pair outright* - the DLQ is genuinely correct wherever
an async invoker exists, and the Lambda `DeadLetterConfig` is pinned by an author-owned fitness
test; only the alarm was dead. *Alarming on the DynamoDB watermark item* - a CloudWatch alarm cannot
read an item, and a Lambda poller to translate it would be a new always-on component whose own
failure is another silent one. *A metric published on every execution rather than on the verified
watermark path* - it would stay healthy through an incomplete export, i.e. through the one failure
this alarm exists for. *A 24-hour window* - it leaves no margin over the nightly cadence plus a 4 h
timeout, and would page on any late run. *Reusing `ops-alarm`'s default `treatMissingData`* - the
default is the trap, not the convenience.

---

## Proposed `docs/PROJECT-PLAN.md` board row

| **F5 — sync alarms that can fire** | `CODE-COMPLETE` (2026-09-23) | The 28 h fail-closed rule has no escape hatch, so alarms are the only backstop - and three could not fire. Export DLQ alarms watched queues no synchronous invoke can write (now Lambda `Errors`); `metricFailed()` missed `ExecutionsTimedOut`/`ExecutionsAborted`, so a 4 h hang alerted nobody (both alarmed); an incomplete export *succeeds*, so the workflow now publishes a watermark heartbeat on the verified-fresh path and alarms on its silence (`SUM < 1` over 26 h, `TreatMissingData` **BREACHING**, verified in the synthesized template) - covering failure, timeout, abort, incomplete export and "EventBridge never fired". The EventBridge target gained a DLQ + retry policy + a DLQ-depth alarm, since a target EventBridge cannot invoke produces no execution metric at all. Nine mutations confirmed red. Synth-verified only; live alarm-transition and `putMetricData` parameter-shape drills remain required. No deployment occurred. |
