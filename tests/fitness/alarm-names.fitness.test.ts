// Fitness test file (author-owned, D-114): pins the alarm set, so a renamed or dropped alarm breaks
// the build and the `docs/RUNBOOK.md` alarm table stays true.
//
// The other alarm tests (`observability`, `sync-alarms`, `cost-controls`) check alarm PROPERTIES:
// the metric, the threshold, the SNS action. None of them checks the NAMES. An operator finds an alarm
// in the console and in the runbook by its name. A renamed alarm also gets a new logical id, and
// CloudFormation then deletes the old alarm and creates a new one.
//
// No alarm sets `AlarmName`, so CloudFormation generates the name from the logical id. The test pins
// the logical id without its 8-character hash suffix: the readable construct path.
// The synth has both sources configured, so every alarm the code can make is present.
// A new alarm: add it to EXPECTED, and add a row to `docs/RUNBOOK.md` when an operator must act on it.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';

const EXPECTED = [
  // RagIngestionStack (15)
  'ConfluenceIngestionBudgetStopAlarm',
  'ConfluenceIngestionExportErrorsAlarm',
  'ConfluenceIngestionQuarantineAlarm',
  'ConfluenceIngestionStaleProjectAlarm',
  'IngestionBudgetStopAlarm',
  'IngestionExportErrorsAlarm',
  'IngestionQuarantineAlarm',
  'IngestionStaleProjectAlarm',
  'S3VectorsKbKbIngestionFailureAlarm',
  'SyncWorkflowSourceFreshnessAlarmconfluence',
  'SyncWorkflowSourceFreshnessAlarmgitlab',
  'SyncWorkflowSyncAbortedExecutionsAlarm',
  'SyncWorkflowSyncFailedExecutionsAlarm',
  'SyncWorkflowSyncTargetDlqAlarm',
  'SyncWorkflowSyncTimedOutExecutionsAlarm',
  // RagRetrievalStack (12)
  'CostControlBreakerUnrecognisedAlarm',
  'CostControlCircuitBreakerErrorsAlarm',
  'CostControlKillSwitchEngagedAlarm',
  'ObservabilityAuditDeliveryFailedAlarm',
  'ObservabilityBedrockThrottlesAlarm',
  'ObservabilityCapReachedAlarm',
  'ObservabilityPermanentRetrievalErrorsAlarm',
  'ObservabilityRefusalRateAlarm',
  'QueryApiApi5xxAlarm',
  'QueryApiQueryFnDurationAlarm',
  'QueryApiQueryFnErrorsAlarm',
  'QueryApiQueryFnThrottlesAlarm',
].sort();

function alarmIds(): string[] {
  const app = new App({ context: { gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' } });
  const ingestion = buildIngestionStack(app, false);
  const retrieval = buildRetrievalStack(app, ingestion, false);
  return [ingestion, retrieval].flatMap((stack) => {
    const alarms = Template.fromStack(stack).findResources('AWS::CloudWatch::Alarm');
    return Object.entries(alarms).map(([logicalId, r]) => {
      // A hand-set name would bypass the logical-id pin; it must be pinned here instead.
      expect((r.Properties as { AlarmName?: unknown }).AlarmName, logicalId).toBeUndefined();
      return logicalId.replace(/[0-9A-F]{8}$/, '');
    });
  }).sort();
}

describe('fitness: the alarm set is pinned by name (D-114)', () => {
  const ids = alarmIds();

  it('synthesizes exactly the 27 pinned alarms', () => {
    expect(ids).toEqual(EXPECTED);
    expect(ids).toHaveLength(27);
  });

  it('every alarm named in docs/RUNBOOK.md exists in the synth', () => {
    const runbook = readFileSync(new URL('../../docs/RUNBOOK.md', import.meta.url), 'utf8');
    // Backticked names such as `CapReachedAlarm` or `SourceFreshnessAlarm-<source>`.
    const named = [...runbook.matchAll(/`([A-Z]\w*Alarm)(?:-<source>)?`/g)].map((m) => m[1]!);
    expect(named.length).toBeGreaterThanOrEqual(7);
    for (const name of new Set(named)) {
      expect(ids.some((id) => id.includes(name)), `${name} is in the runbook but not in the synth`).toBe(true);
    }
  });
});
