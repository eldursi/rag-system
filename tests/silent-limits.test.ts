// Four guards whose failure does not point at its cause.
//
// Each was true when written and protected by nothing. They sit together because they share one
// property, not because they are the same kind of thing: when one is removed or weakened, the
// system keeps building, keeps deploying and keeps answering - and the symptom, if any, accuses
// something else.
//
//   enforceSSL    a bucket policy denying s3:* over plaintext HTTP. Remove it and nothing errors;
//                 the corpus is simply reachable unencrypted in transit.
//   reserved      the query Lambda's concurrency cap. Remove it and a burst multiplies Bedrock
//   concurrency   spend with no ceiling, while `QueryFnThrottlesAlarm` can never fire again -
//                 there is no cap left to hit.
//   grounding     contextual grounding blocks what scores BELOW the threshold, so 0 blocks
//   threshold     nothing while the guardrail still reports `action: BLOCK` and `enabled: true`.
//   retrieval     a top-k of 0 retrieves nothing, so every query refuses and the system reads as
//   breadth       broken rather than misconfigured - which is how D-23 presented, live.
//
// Each knob is asserted through the STACK, not only through its parser: a parser with its own
// suite still leaves the call site free to stop calling it.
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

describe('deployed-shape limits', () => {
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

describe('a grounding threshold of zero is refused, not merely discouraged', () => {
  // Both stacks that read the knob: the legacy `RagStack` still serves until ADR-0017's cutover,
  // so guarding only the new one would leave the live one open.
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

describe('the retrieval breadth knob refuses values that would disable retrieval', () => {
  it('rejects 0, negatives and fractions at deploy time rather than at query time', () => {
    for (const bad of [0, -5, 3.7, '0']) {
      expect(() => parseOptionalPositiveInteger(bad, 'numberOfResults'), `${bad} should be refused`).toThrow(
        /positive integer/,
      );
    }
  });

  // The parser existing does not help if `retrieval-stack.ts` goes back to its inline ternary.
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
