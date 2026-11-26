// ADR-0002 Gate 2 (org-wide launch) evidence gate: validates the *record of evidence*, not an LLM or a live service. The
// actual judge, human calibration and experimental observations happen in the destination
// environment; this small validator makes their absence fail closed in review/CI without placing
// raw employee queries in the repository.

export const REQUIRED_CATEGORIES = Object.freeze([
  'answer-usefulness',
  'citation-support',
  'refusal-behavior',
  'exact-match-quality',
]);

function record(value, name) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${name} must be an object`);
  }
  return value;
}

function exactKeys(value, keys, name) {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new Error(`${name} must contain exactly: ${expected.join(', ')}`);
  }
}

function string(value, name) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${name} must be a non-empty string`);
  return value.trim();
}

function reference(value, name) {
  const result = string(value, name);
  if (/replace-me|example\.invalid|\b(todo|tbd)\b/i.test(result)) {
    throw new Error(`${name} contains a placeholder`);
  }
  return result;
}

function integer(value, name, { min, max = Number.MAX_SAFE_INTEGER }) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}`);
  }
  return value;
}

function unitInterval(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`${name} must be a number from 0 to 1`);
  }
  return value;
}

function validateDerivedDatasetPolicy(value) {
  const policy = record(value, 'caseSet.derivedDatasetPolicy');
  const kind = string(policy.kind, 'caseSet.derivedDatasetPolicy.kind');
  if (kind === 'not-retained') {
    exactKeys(policy, ['kind'], 'caseSet.derivedDatasetPolicy');
    return;
  }
  if (kind !== 'retained') throw new Error('caseSet.derivedDatasetPolicy.kind must be retained or not-retained');
  exactKeys(policy, ['kind', 'reference', 'retentionDays'], 'caseSet.derivedDatasetPolicy');
  integer(policy.retentionDays, 'caseSet.derivedDatasetPolicy.retentionDays', { min: 1 });
  reference(policy.reference, 'caseSet.derivedDatasetPolicy.reference');
}

function validateCaseSet(value) {
  const caseSet = record(value, 'caseSet');
  exactKeys(caseSet, ['derivedDatasetPolicy', 'kind', 'rawQueryRetentionDays', 'reference', 'sha256'], 'caseSet');
  if (caseSet.kind !== 'harvested-real-queries') throw new Error('caseSet.kind must be harvested-real-queries');
  reference(caseSet.reference, 'caseSet.reference');
  if (typeof caseSet.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(caseSet.sha256)) {
    throw new Error('caseSet.sha256 must be a SHA-256 hex digest');
  }
  // The one-month retention rule (D-26) keeps raw feedback/audit information for one month. Evaluation harvesting must stay
  // inside that window; a derived set may be retained only under its separately recorded policy.
  integer(caseSet.rawQueryRetentionDays, 'caseSet.rawQueryRetentionDays', { min: 1, max: 30 });
  validateDerivedDatasetPolicy(caseSet.derivedDatasetPolicy);
}

function validateCalibration(value) {
  const calibration = record(value, 'calibration');
  exactKeys(calibration, ['humanLabelRecord', 'judgeRunRecord', 'methodRecord'], 'calibration');
  reference(calibration.humanLabelRecord, 'calibration.humanLabelRecord');
  reference(calibration.judgeRunRecord, 'calibration.judgeRunRecord');
  reference(calibration.methodRecord, 'calibration.methodRecord');
}

// A quality bar must be ABOVE zero, not merely within [0, 1].
//
// `unitInterval` accepted 0, so a record could be `status: approved` with every bar set to zero
// and pass as structurally valid - an endorsement for general use carrying no quality requirement
// at all. That is exactly the absence this gate exists to make fail closed, and it arrived wearing
// a number, which is how it got past a range check.
//
// Strictly greater than zero is the minimal honest tightening: it rejects "no requirement" without
// inventing what the requirement should be. Choosing a floor like 0.5 would be this validator
// deciding the quality policy, which is the reviewers' job, not its own. 1.0 stays legal -
// demanding perfection is implausible but it is a real choice, and rejecting it would be the same
// over-reach in the other direction.
function qualityBar(value, name) {
  unitInterval(value, name);
  if (value === 0) throw new Error(`${name} must be greater than 0 - a bar of 0 is no bar`);
  return value;
}

function validateBars(value) {
  const bars = record(value, 'categoryBars');
  exactKeys(bars, REQUIRED_CATEGORIES, 'categoryBars');
  for (const category of REQUIRED_CATEGORIES) qualityBar(bars[category], `categoryBars.${category}`);
}

function validateRegressionGate(value) {
  const regression = record(value, 'regressionGate');
  exactKeys(regression, ['caseSetReference', 'ciJobRecord'], 'regressionGate');
  reference(regression.caseSetReference, 'regressionGate.caseSetReference');
  reference(regression.ciJobRecord, 'regressionGate.ciJobRecord');
}

/**
 * Throws unless the record has every ADR-0002 Gate 2 decision/evidence reference required for an endorsed
 * general-use release. Structural validity never proves that the referenced records are true;
 * reviewers still inspect their controlled evidence and target-account outputs.
 */
export function validateGeneralUseGate(value) {
  const gate = record(value, 'general-use gate record');
  exactKeys(gate, [
    'calibration', 'caseSet', 'categoryBars', 'decision', 'gate', 'observedExperimentalOperation',
    'regressionGate', 'schemaVersion', 'status',
  ], 'general-use gate record');
  if (gate.schemaVersion !== 1) throw new Error('schemaVersion must be 1');
  if (gate.gate !== 'endorsed-general-use') throw new Error('gate must be endorsed-general-use');
  if (gate.status !== 'approved') throw new Error('status must be approved');
  validateCaseSet(gate.caseSet);
  validateCalibration(gate.calibration);
  validateBars(gate.categoryBars);
  reference(gate.observedExperimentalOperation, 'observedExperimentalOperation');
  validateRegressionGate(gate.regressionGate);
  const decision = record(gate.decision, 'decision');
  exactKeys(decision, ['outcome', 'record'], 'decision');
  if (decision.outcome !== 'go') throw new Error('decision.outcome must be go');
  reference(decision.record, 'decision.record');
}
