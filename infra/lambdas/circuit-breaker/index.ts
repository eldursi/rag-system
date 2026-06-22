// Circuit-breaker Lambda (ticket #14, ADR-0007 layer 3). Subscribed to the AWS Budgets SNS topic;
// when the daily cost budget is breached it ENGAGES the kill-switch by writing the kill-switch item
// in the cost table (pk='killswitch', engaged=true). DynamoCostGuard's atomic TransactWrite then
// blocks every subsequent agentic call (ConditionCheck on `engaged`).
//
// The kill-switch substrate is DynamoDB, not SSM (ADR-0007 update 2026-06-22) — so the breaker just
// flips one item, and the same atomic check the cost guard already does enforces it.
//
// Core logic is client-INJECTED (engageKillSwitch) so it is unit-testable with a fake client and
// zero live AWS (ADR-0013); the Lambda export is a thin wrapper.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';

export interface DocClient {
  send(command: unknown): Promise<unknown>;
}

export interface KillSwitchConfig {
  readonly tableName: string;
  readonly partitionKeyName: string;
  readonly killSwitchKey: string;
  readonly nowIso: string; // injected for deterministic tests
}

// Idempotent: engaging an already-engaged switch is a harmless overwrite. Records who/when for the
// audit trail and the kill-switch runbook (manual reset clears `engaged`).
export async function engageKillSwitch(client: DocClient, config: KillSwitchConfig): Promise<void> {
  await client.send(
    new PutCommand({
      TableName: config.tableName,
      Item: {
        [config.partitionKeyName]: config.killSwitchKey,
        engaged: true,
        engagedAt: config.nowIso,
        engagedBy: 'budget-circuit-breaker',
      },
    }),
  );
}

const TABLE = process.env.COST_TABLE_NAME ?? '';
const PK = process.env.PARTITION_KEY_NAME ?? 'pk';
const KILL_KEY = process.env.KILL_SWITCH_KEY ?? 'killswitch';
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));

// SNS-triggered entry point. We engage on ANY budget notification delivered here (the budget itself
// defines the threshold), so the event body is not parsed — receipt means "over budget".
export async function handler(): Promise<void> {
  if (!TABLE) throw new Error('COST_TABLE_NAME not set');
  await engageKillSwitch(doc, {
    tableName: TABLE,
    partitionKeyName: PK,
    killSwitchKey: KILL_KEY,
    nowIso: new Date().toISOString(),
  });
}
