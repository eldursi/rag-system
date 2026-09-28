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
import { RagStack } from '../infra/app.js';
import { parseOptionalUnitInterval, parseOptionalPositiveInteger } from '../infra/config.js';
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

  // As with the breadth knob, the two cases above test the PARSER. Proven hollow on 2026-09-28 by
  // stripping `parseOptionalUnitInterval` from the call site: all of them still passed. These two
  // test the wiring, on both stacks that read the knob - the legacy `RagStack` still serves until
  // ADR-0017's cutover, so it is not enough to guard the new one.
  it('refuses a disabling threshold through RagRetrievalStack, not just through the parser', () => {
    expect(() => {
      const app = new App({
        context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG', groundingThreshold: '0' },
      });
      buildRetrievalStack(app, buildIngestionStack(app, false), false);
    }).toThrow(/0, 1/);
  });

  it('refuses a disabling threshold through the legacy RagStack too', () => {
    expect(() => {
      const app = new App({ context: { groundingThreshold: '0' } });
      new RagStack(app, 'ZeroThresholdLegacyStack', { env: { region: 'eu-west-1' } });
    }).toThrow(/0, 1/);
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

// `numberOfResults` is the same story as the threshold, in a different type. It was parsed with an
// inline `Number.isFinite(...)` ternary while every sibling knob used a named, throwing parser -
// so 0, -5 and 3.7 all passed through to the Bedrock request. A top-k of 0 retrieves nothing, so
// AnswerPolicy refuses every query and the system reads as broken rather than misconfigured, which
// is exactly how D-23 presented. The production path was already safe (`positiveInteger` in
// deployment-config); this closes the CDK-context path behind it.
describe('the retrieval breadth knob refuses values that would disable retrieval', () => {
  it('rejects 0, negatives and fractions at deploy time rather than at query time', () => {
    for (const bad of [0, -5, 3.7, '0']) {
      expect(() => parseOptionalPositiveInteger(bad, 'numberOfResults'), `${bad} should be refused`).toThrow(
        /positive integer/,
      );
    }
  });

  // The two above test the parser. This one tests the WIRING, which is the thing that was broken:
  // the parser existing does not help if `retrieval-stack.ts` goes back to its inline ternary.
  it('refuses a disabling breadth through the stack, not just through the parser', () => {
    expect(() => {
      const app = new App({
        context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG', numberOfResults: '0' },
      });
      buildRetrievalStack(app, buildIngestionStack(app, false), false);
    }).toThrow(/positive integer/);
  });

  it('accepts real breadths and leaves unset alone, so the adapter default still applies', () => {
    expect(parseOptionalPositiveInteger(20, 'numberOfResults')).toBe(20);
    expect(parseOptionalPositiveInteger('12', 'numberOfResults')).toBe(12);
    expect(parseOptionalPositiveInteger(undefined, 'numberOfResults')).toBeUndefined();
    expect(parseOptionalPositiveInteger('', 'numberOfResults')).toBeUndefined();
  });
});
