// Sync steps: the shared pieces of the 2 sync machines (ADR-0022): `notify`, the 1 email both machines
// send, the ingestion request contract and the export owner.
// ExportSource (export-source-construct.ts) builds its own states. Tests:
// tests/architecture/sync-machines.architecture.test.ts.
// Rules: every Choice comparison sits behind IsPresent; every email holds only the source, the error
// name and the execution ARN (D26).
import { JsonPath, TaskInput } from 'aws-cdk-lib/aws-stepfunctions';
import { SnsPublish } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import syncProtocol from '../../contracts/sync-protocol.contract.json' with { type: 'json' };
import { SNS_RETRY } from './sync-timing.js';

// The last complete sync heartbeat (D-40). The DynamoDB last complete sync is what /query reads, but a CloudWatch alarm
// cannot read an item, so IngestSource publishes this metric after the commit only, and the
// freshness alarm watches its SILENCE.
export const SYNC_METRIC_NAMESPACE = 'RagIngestion/Sync';
export const LAST_COMPLETE_SYNC_METRIC_NAME = 'LastCompleteSyncUpdated';

/** 1 configured source: its name and its Knowledge Base data source. */
export interface SyncBranch {
  readonly name: string; // e.g. 'gitlab'
  readonly dataSourceId: string;
}

/** The ingestion request every source sends (ADR-0022): `ingestionRequest` in the sync contract. */
export const INGESTION_REQUEST = syncProtocol.ingestionRequest;

export interface NotifyProps {
  readonly topic: ITopic;
  /** Fixed per state, for example `RAG sync: export failed`. */
  readonly subject: string;
  /** A literal or a JsonPath. */
  readonly source: string;
}

/**
 * 1 OpsAlerts email (section 5.5): `{source, error, execution}`, no Cause and no state. It reads
 * `$.error.Error`, so every path into it must set `$.error` (a Catch).
 */
export function notify(scope: Construct, id: string, props: NotifyProps): SnsPublish {
  const task = new SnsPublish(scope, id, {
    topic: props.topic,
    subject: props.subject,
    message: TaskInput.fromObject({
      source: props.source,
      error: JsonPath.stringAt('$.error.Error'),
      execution: JsonPath.stringAt('$$.Execution.Id'),
    }),
    resultPath: JsonPath.DISCARD,
  });
  task.addRetry(SNS_RETRY);
  return task;
}

/** The export owner: 1 per ExportSource execution, so only that execution can hold or release its lock. */
export const EXPORT_OWNER = "States.Format('export#{}', $$.Execution.Name)";
