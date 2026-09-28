import assert from 'node:assert/strict';
import test from 'node:test';
import { REQUIRED_CATEGORIES, validateGeneralUseGate } from '../general-use-gate.mjs';
import { readFileSync } from 'node:fs';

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

// Everything below tests a REFUSAL. This validator's only job is to make missing evidence fail
// closed, so what it DECLINES is the whole of its value - and the first of these was a live hole.

test('refuses a quality bar of zero, which is an endorsement with no requirement at all', () => {
  const record = approvedRecord();
  record.categoryBars['answer-usefulness'] = 0;
  assert.throws(() => validateGeneralUseGate(record), /answer-usefulness must be greater than 0/);
});

test('still permits a bar of 1.0 - implausible, but a real choice and not this validator’s call', () => {
  const record = approvedRecord();
  for (const category of REQUIRED_CATEGORIES) record.categoryBars[category] = 1;
  assert.doesNotThrow(() => validateGeneralUseGate(record));
});

test('refuses a bar outside the unit interval', () => {
  for (const bad of [-0.1, 1.1, Number.NaN, '0.8']) {
    const record = approvedRecord();
    record.categoryBars['citation-support'] = bad;
    assert.throws(() => validateGeneralUseGate(record), /citation-support/);
  }
});

test('refuses a record that has not actually been approved', () => {
  for (const [field, value] of [['status', 'pending'], ['gate', 'experimental-trial'], ['schemaVersion', 2]]) {
    const record = approvedRecord();
    record[field] = value;
    assert.throws(() => validateGeneralUseGate(record), new RegExp(field));
  }
});

test('refuses a case set that is not harvested from real queries', () => {
  const record = approvedRecord();
  record.caseSet.kind = 'synthetic';
  assert.throws(() => validateGeneralUseGate(record), /harvested-real-queries/);
});

test('refuses a case set with no verifiable digest', () => {
  for (const bad of ['abc', 'g'.repeat(64), '']) {
    const record = approvedRecord();
    record.caseSet.sha256 = bad;
    assert.throws(() => validateGeneralUseGate(record), /sha256/);
  }
});

test('refuses calibration evidence that is a placeholder', () => {
  for (const field of ['humanLabelRecord', 'judgeRunRecord', 'methodRecord']) {
    const record = approvedRecord();
    record.calibration[field] = 'TBD';
    assert.throws(() => validateGeneralUseGate(record), /placeholder/);
  }
});

test('refuses a missing regression gate, so a promotion cannot skip CI', () => {
  const missing = approvedRecord();
  delete missing.regressionGate.ciJobRecord;
  assert.throws(() => validateGeneralUseGate(missing), /regressionGate/);

  const placeholder = approvedRecord();
  placeholder.regressionGate.caseSetReference = 'replace-me';
  assert.throws(() => validateGeneralUseGate(placeholder), /placeholder/);
});

test('refuses a record with no observed trial operation', () => {
  const record = approvedRecord();
  record.observedExperimentalOperation = 'example.invalid/nothing';
  assert.throws(() => validateGeneralUseGate(record), /placeholder/);
});

// exactKeys guards BOTH directions. An unknown key is how a renamed-but-not-removed field, or a
// record written against a future schema, would otherwise slip through half-validated.
test('refuses an unknown field rather than ignoring it', () => {
  const record = approvedRecord();
  record.extraEvidence = 'controlled-evidence://something';
  assert.throws(() => validateGeneralUseGate(record), /must contain exactly/);
});

// The checked-in example is a TEMPLATE, and `eval/README.md` states as a requirement that it must
// fail: it exists to be copied and filled in, not to be a record. Every test above exercises the
// validator against records built in this file, so none of them would notice if the shipped
// example itself became valid - somebody filling in the `replace-me` placeholders while testing,
// or flipping `status` to `approved`, would put a file in the repository that validates as an
// approval for the launch gate ADR-0002 parks org-wide rollout behind, with this suite still green.
test('the checked-in example template is rejected, as its README promises', () => {
  const example = JSON.parse(
    readFileSync(new URL('../general-use-gate.example.json', import.meta.url), 'utf8'),
  );
  assert.throws(
    () => validateGeneralUseGate(example),
    'eval/general-use-gate.example.json now VALIDATES. It is a placeholder template and must not: ' +
      'either it was filled in and committed by mistake, or its status was flipped to approved.',
  );
});
