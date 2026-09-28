// Two deployed-shape limits that fail OPEN, and were guarded by nothing.
//
// Both were verified true against the synthesized templates on 2026-09-28 - and that is exactly
// the problem this file fixes. A property that is merely true today is one refactor away from
// being false, and neither of these announces its own removal: delete either and every test stays
// green, the stacks still deploy, and the system keeps answering questions. It is simply less
// safe, in a way nobody would notice until it mattered.
//
// That is the shared property, and the reason they sit in one file rather than two: they are the
// limits whose absence is silent. Everything else this repo protects fails CLOSED and says so.
//
//   enforceSSL   a bucket policy denying s3:* over plaintext HTTP. Without it the corpus - the
//                employee-readable evidence spine - is reachable unencrypted in transit. Nothing
//                errors; requests just stop being required to use TLS.
//   reserved     the query Lambda's concurrency cap. Without it, concurrent executions are
//   concurrency  unbounded, so a burst multiplies Bedrock spend with no ceiling, and
//                `QueryFnThrottlesAlarm` - which exists to report hitting this cap - can never
//                fire again, because there is no cap to hit.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import { parseOptionalUnitInterval } from '../infra/config.js';
import { buildRetrievalStack } from '../infra/retrieval-stack.js';

function templates() {
  const app = new App({ context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' } });
  const ingestion = buildIngestionStack(app, false);
  const retrieval = buildRetrievalStack(app, ingestion, false);
  return { ingestion: Template.fromStack(ingestion), retrieval: Template.fromStack(retrieval) };
}

describe('limits whose removal would be silent', () => {
  it('denies plaintext access to the corpus bucket (enforceSSL)', () => {
    templates().ingestion.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Action: 's3:*',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        ]),
      },
    });
  });

  it('caps query Lambda concurrency, so the throttles alarm has something to report', () => {
    const fns = templates().retrieval.findResources('AWS::Lambda::Function');
    const reserved = Object.values(fns)
      .map((f) => (f as { Properties?: { ReservedConcurrentExecutions?: number } }).Properties?.ReservedConcurrentExecutions)
      .filter((v): v is number => typeof v === 'number');

    // Asserted as "at least one bounded function", not as a specific id: the query Lambda is the
    // one that spends money per invocation, and pinning its logical id would break on any rename.
    expect(reserved.length, 'no Lambda in RagRetrievalStack bounds its concurrency').toBeGreaterThan(0);
    for (const v of reserved) expect(v).toBeGreaterThan(0);
  });
});

// A grounding threshold of 0 is the same shape as the two limits above, in a single number.
//
// AWS contextual grounding blocks content scoring BELOW the threshold, so 0 blocks nothing - while
// the synthesized guardrail still carries `action: BLOCK` and `enabled: true`. Every structural
// check keeps passing and invariant #6 is vacuous. `general-use-gate.mjs` already refuses a quality
// bar of 0 as "an endorsement with no requirement at all"; this is the identical argument applied
// to the knob that decides whether an ungrounded answer reaches a person.
describe('a grounding threshold of zero is refused, not merely discouraged', () => {
  it('rejects 0, which would disable grounding while looking enabled', () => {
    expect(() => parseOptionalUnitInterval(0)).toThrow(/0, 1/);
    expect(() => parseOptionalUnitInterval('0')).toThrow();
  });

  it('still accepts the real range, including the provisional default and 1', () => {
    expect(parseOptionalUnitInterval(0.7)).toBe(0.7);
    expect(parseOptionalUnitInterval(1)).toBe(1);
    // Unset stays unset - the construct applies its own 0.7 default.
    expect(parseOptionalUnitInterval(undefined)).toBeUndefined();
  });

  it('still rejects the out-of-range values it always did', () => {
    for (const bad of [-0.1, 1.1, 'abc', NaN]) expect(() => parseOptionalUnitInterval(bad)).toThrow();
  });
});
