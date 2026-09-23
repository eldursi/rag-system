import assert from 'node:assert/strict';
import test from 'node:test';
import { REQUIRED_CATEGORIES, validateGeneralUseGate } from '../general-use-gate.mjs';

function approvedRecord() {
  return {
    schemaVersion: 1,
    gate: 'endorsed-general-use',
    status: 'approved',
    caseSet: {
      kind: 'harvested-real-queries',
      reference: 'controlled-evidence://evaluation/case-set-2026-10',
      sha256: 'a'.repeat(64),
      rawQueryRetentionDays: 30,
      derivedDatasetPolicy: { kind: 'retained', retentionDays: 365, reference: 'controlled-evidence://retention/derived-eval-v1' },
    },
    calibration: {
      humanLabelRecord: 'controlled-evidence://evaluation/human-labels-2026-10',
      judgeRunRecord: 'controlled-evidence://evaluation/judge-calibration-2026-10',
      methodRecord: 'controlled-evidence://evaluation/judge-method-v1',
    },
    categoryBars: Object.fromEntries(REQUIRED_CATEGORIES.map((category) => [category, 0.8])),
    observedExperimentalOperation: 'controlled-evidence://trial/observations-2026-10',
    regressionGate: {
      caseSetReference: 'controlled-evidence://evaluation/regression-set-2026-10',
      ciJobRecord: 'controlled-evidence://ci/eval-regression-job',
    },
    decision: { outcome: 'go', record: 'controlled-evidence://decision/general-use-2026-10' },
  };
}

test('accepts a complete approved general-use evidence record', () => {
  assert.doesNotThrow(() => validateGeneralUseGate(approvedRecord()));
});

test('requires every agreed quality category to have an approved numeric bar', () => {
  const record = approvedRecord();
  delete record.categoryBars['citation-support'];
  assert.throws(() => validateGeneralUseGate(record), /citation-support/);
});

test('rejects placeholders and a decision that has not promoted the trial', () => {
  const record = approvedRecord();
  record.calibration.judgeRunRecord = 'replace-me';
  record.decision.outcome = 'keep-experimental';
  assert.throws(() => validateGeneralUseGate(record), /placeholder|decision/);
});

test('does not permit evaluation harvesting to extend raw-query retention beyond one month', () => {
  const record = approvedRecord();
  record.caseSet.rawQueryRetentionDays = 31;
  assert.throws(() => validateGeneralUseGate(record), /rawQueryRetentionDays/);
});

test('requires an explicit policy for separately retained derived data', () => {
  const record = approvedRecord();
  delete record.caseSet.derivedDatasetPolicy;
  assert.throws(() => validateGeneralUseGate(record), /derivedDatasetPolicy/);
});
