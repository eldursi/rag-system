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
// A new alarm: add it to EXPECTED, and add a row with its id to the `docs/RUNBOOK.md` alarm table (D-115).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';

const EXPECTED = [
  // RagIngestionStack (18): design 69 v5.3 slice 69e (D-133) removed the 2 BudgetStop and the 6
  // SyncWorkflow alarms and added 11 (each machine's failed, timed out and aborted; the schedule
  // DLQ; 2 source freshness; 2 exporter Duration).
  'ConfluenceIngestionExportDurationAlarm',
  'ConfluenceIngestionExportErrorsAlarm',
  'ConfluenceIngestionQuarantineAlarm',
  'ConfluenceIngestionStaleProjectAlarm',
  'ExportAllAbortedExecutionsAlarm',
  'ExportAllFailedExecutionsAlarm',
  'ExportAllScheduleDlqAlarm',
  'ExportAllTimedOutExecutionsAlarm',
  'IngestAllAbortedExecutionsAlarm',
  'IngestAllFailedExecutionsAlarm',
  'IngestAllSourceFreshnessAlarmconfluence',
  'IngestAllSourceFreshnessAlarmgitlab',
  'IngestAllTimedOutExecutionsAlarm',
  'IngestionExportDurationAlarm',
  'IngestionExportErrorsAlarm',
  'IngestionQuarantineAlarm',
  'IngestionStaleProjectAlarm',
  'S3VectorsKbKbIngestionFailureAlarm',
  // RagRetrievalStack (13): ticket 71 (D-167) added FeedbackNotifyErrorsAlarm.
  'CostControlBreakerUnrecognisedAlarm',
  'CostControlCircuitBreakerErrorsAlarm',
  'CostControlKillSwitchEngagedAlarm',
  'FeedbackNotifyErrorsAlarm',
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

  it('synthesizes exactly the 31 pinned alarms', () => {
    expect(ids).toEqual(EXPECTED);
    expect(ids).toHaveLength(31);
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

  // D-115 (AWS best-practices check, OPS05-BP01): every pinned alarm has a row in the runbook
  // alarm table, written as its full pinned id. CloudFormation builds the console name as
  // `<stack>-<logical id>-<suffix>`, so the pinned id is what the operator searches for.
  it('every pinned alarm id has a row in the docs/RUNBOOK.md alarm table', () => {
    const runbook = readFileSync(new URL('../../docs/RUNBOOK.md', import.meta.url), 'utf8');
    const lines = runbook.split('\n');
    const header = lines.findIndex((l) => /^\s*\| Alarm \| Meaning \| First action \|/.test(l));
    expect(header, 'the runbook alarm table header is missing').toBeGreaterThan(-1);
    const end = lines.findIndex((l, i) => i > header && !/^\s*\|/.test(l));
    const table = lines.slice(header, end === -1 ? undefined : end).join('\n');
    const missing = EXPECTED.filter((id) => !table.includes(`\`${id}\``));
    expect(missing, 'pinned alarms with no row in the runbook alarm table').toEqual([]);
  });
});
