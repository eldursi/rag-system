// AnswerPolicy tests: prove grounding/refusal behavior is centralized and independent of
// Bedrock Guardrails before the real GroundingPort adapter exists.
import { describe, it, expect } from 'vitest';
import { AnswerPolicy, REFUSAL_TEXT } from './answer-policy.js';
import { FakeGrounding } from '../../adapters/fake/fake-grounding.js';
import { FakeAnswerability } from '../../adapters/fake/fake-answerability.js';
import { err, ok } from '../../core/result/result.js';
import type { Evidence } from '../../core/entities/entities.js';
import type { GroundingPort } from '../ports/grounding-port.js';

const evidence: Evidence = {
  passages: [{ text: 'Retention is 90 days.' }],
  citations: [{ startIndex: 0, endIndex: 10, passageRef: 0 }],
};

// Groups finalization behavior around the two possible grounding outcomes.
describe('AnswerPolicy', () => {
  // Verifies grounded answers return RESOLVED citations (snippet provenance), because successful
  // answers must stay cited with something the caller can verify (C1 at the boundary).
  it('returns a grounded answer with resolved citations when the grounding check passes', async () => {
    const policy = new AnswerPolicy(new FakeGrounding(true));
    const res = await policy.finalise('the user question','Retention is 90 days.', evidence);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.refused).toBe(false);
      expect(res.value.citations).toHaveLength(1);
      expect(res.value.citations[0].snippet).toBe('Retention is 90 days.');
    }
  });

  // Slice 6: the source's modifiedAt is carried onto the caller-facing citation so the UI can show
  // a freshness date ("when").
  it('carries modifiedAt onto the resolved citation when the passage has one', async () => {
    const dated: Evidence = {
      passages: [{ text: 'Retention is 90 days.', sourceUri: 's3://p', title: 'Policy', modifiedAt: 1717200000 }],
      citations: [{ startIndex: 0, endIndex: 1, passageRef: 0 }],
    };
    const res = await new AnswerPolicy(new FakeGrounding(true)).finalise('q', 'Retention is 90 days.', dated);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.citations[0].modifiedAt).toBe(1717200000);
  });

  // C1: a citation whose passageRef does not resolve is DROPPED (never shipped); duplicate refs to
  // the same passage collapse to one source.
  it('drops dangling citation refs and dedupes by passage (C1)', async () => {
    const policy = new AnswerPolicy(new FakeGrounding(true));
    const messy: Evidence = {
      passages: [{ text: 'p0', sourceUri: 's3://p0' }],
      citations: [
        { startIndex: 0, endIndex: 1, passageRef: 0 },
        { startIndex: 2, endIndex: 3, passageRef: 0 }, // duplicate ref -> deduped
        { startIndex: 0, endIndex: 1, passageRef: 9 }, // dangling -> dropped
      ],
    };
    const res = await policy.finalise('the user question','p0', messy);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.citations).toHaveLength(1);
      expect(res.value.citations[0].sourceUri).toBe('s3://p0');
    }
  });

  // RetrieveAndGenerate emits the same source as several passages (distinct passageRefs);
  // content-identical citations must collapse to one card, not repeat the source.
  it('dedupes citations that are DIFFERENT passages but the SAME source content', async () => {
    const policy = new AnswerPolicy(new FakeGrounding(true));
    const dupContent: Evidence = {
      passages: [
        { text: 'Deploys go through the deployer.', sourceUri: 's3://runbook', title: 'Runbook' },
        { text: 'Deploys go through the deployer.', sourceUri: 's3://runbook', title: 'Runbook' },
      ],
      citations: [
        { startIndex: 0, endIndex: 1, passageRef: 0 },
        { startIndex: 5, endIndex: 6, passageRef: 1 }, // distinct ref, identical content -> deduped
      ],
    };
    const res = await policy.finalise('how do we deploy', 'Deploys go through the deployer.', dupContent);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.citations).toHaveLength(1);
      expect(res.value.citations[0].title).toBe('Runbook');
    }
  });

  // Verifies ungrounded answers become graceful refusals, because ADR-0008 forbids returning
  // confident guesses or block pages.
  it('refuses gracefully (not a block) when ungrounded (invariant R1/G1)', async () => {
    const policy = new AnswerPolicy(new FakeGrounding(false));
    const res = await policy.finalise('the user question','a confident guess', evidence);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.refused).toBe(true);
      expect(res.value.text).toBe(REFUSAL_TEXT);
      expect(res.value.citations).toHaveLength(0);
    }
  });

  // H4: nothing to ground -> graceful refusal BEFORE Guardrails is ever called (an empty answer
  // would otherwise 502 ApplyGuardrail or ship vacuously "grounded").
  it('refuses without calling grounding when the answer text is empty', async () => {
    let called = false;
    const spy: GroundingPort = {
      async check() {
        called = true;
        return ok({ grounded: true });
      },
    };
    const res = await new AnswerPolicy(spy).finalise('the user question','   ', evidence);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.refused).toBe(true);
      expect(res.value.text).toBe(REFUSAL_TEXT);
    }
    expect(called).toBe(false); // grounding never called - refused at the gate
  });

  it('refuses when evidence has no passages (nothing to ground)', async () => {
    const res = await new AnswerPolicy(new FakeGrounding(true)).finalise('the user question','something', { passages: [], citations: [] });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.refused).toBe(true);
  });

  // C1: an answer whose citations all dangle has nothing verifiable to ship -> refuse.
  it('refuses when no citation resolves to a passage (C1)', async () => {
    const dangling: Evidence = { passages: [{ text: 'p0' }], citations: [{ startIndex: 0, endIndex: 1, passageRef: 9 }] };
    const res = await new AnswerPolicy(new FakeGrounding(true)).finalise('the user question','answer', dangling);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.refused).toBe(true);
  });

  // Verifies refusal traces are preserved for audit logging, because ticket #10 requires every
  // grounding block to be logged with its trace event for threshold tuning.
  it('carries grounding trace on graceful refusal for audit logging', async () => {
    const trace = [{ step: 1, type: 'grounding-block', detail: 'unsupported answer' }];
    const policy = new AnswerPolicy(new FakeGrounding(false, trace));
    const res = await policy.finalise('the user question','a confident guess', evidence);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.refused).toBe(true);
      expect(res.value.trace).toEqual(trace);
    }
  });

  // Answerability judge (roadmap R1 / ADR-0008 amendment). Only runs on MODEL-GENERATED answers
  // (evidence.generatedAnswer set) - the exact tier is deterministic passage text and stays LLM-free.
  const generatedEvidence: Evidence = { ...evidence, generatedAnswer: 'a model-written answer' };

  it('refuses when grounded but the answerability judge says a model answer is a non-answer', async () => {
    const trace = [{ step: 0, type: 'answerability', detail: 'NO_ANSWER' }];
    const policy = new AnswerPolicy(new FakeGrounding(true), new FakeAnswerability(false, trace));
    const res = await policy.finalise('what was Q3 revenue?', 'I could not find that in the docs.', generatedEvidence);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.refused).toBe(true);
      expect(res.value.text).toBe(REFUSAL_TEXT);
      expect(res.value.citations).toHaveLength(0);
      expect(res.value.trace).toEqual(trace);
    }
  });

  it('answers when a model answer is grounded AND the judge says it is answerable', async () => {
    const policy = new AnswerPolicy(new FakeGrounding(true), new FakeAnswerability(true));
    const res = await policy.finalise('the user question', 'Retention is 90 days.', generatedEvidence);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.refused).toBe(false);
  });

  // The GROUNDING backend must fail CLOSED - the opposite of the judge directly below, and the
  // asymmetry is the whole point. The judge answers "is this a soft refusal?", so losing it costs
  // a nicety and availability wins. Guardrails answers "is this answer supported by the evidence?",
  // which is the question the system exists to answer; losing it means we cannot tell, and shipping
  // an answer we cannot vouch for is exactly what ADR-0008 and invariant #6 forbid.
  //
  // This had NO test. Deleting `if (!checked.ok) return checked;` left all 458 tests green, so a
  // Guardrails outage would have shipped unverified answers as grounded, silently. The risk is not
  // hypothetical: the two behaviours sit five lines apart in one file, and the fail-OPEN one is the
  // documented one - someone making them "consistent" would flip this with nothing going red.
  it('fails CLOSED: surfaces the error when the GROUNDING backend fails, never an answer', async () => {
    let checks = 0;
    const brokenGrounding: GroundingPort = {
      async check() {
        checks += 1;
        return err({ kind: 'grounding/backend-unavailable', message: 'ApplyGuardrail timed out' });
      },
    };
    const res = await new AnswerPolicy(brokenGrounding).finalise('the user question', 'Retention is 90 days.', evidence);

    expect(checks).toBe(1); // it really did reach the grounding call
    expect(res.ok).toBe(false); // a typed error, NOT ok({ refused: true }) and NOT an answer
    if (!res.ok) expect(res.error.kind).toBe('grounding/backend-unavailable');
  });

  it('fails OPEN: ships the grounded model answer when the judge backend errors (availability > catching soft-refusals)', async () => {
    const policy = new AnswerPolicy(new FakeGrounding(true), new FakeAnswerability(true, [], /* fail */ true));
    const res = await policy.finalise('the user question', 'Retention is 90 days.', generatedEvidence);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.refused).toBe(false);
      expect(res.value.citations).toHaveLength(1);
    }
  });

  it('does NOT run the judge on the exact tier (no generatedAnswer) - keeps that tier LLM-free (D3)', async () => {
    // A judge that would REFUSE (answerable=false) is wired, but the answer is exact-tier passage text
    // (no generatedAnswer), so the judge must be skipped and the answer ships.
    const policy = new AnswerPolicy(new FakeGrounding(true), new FakeAnswerability(false));
    const res = await policy.finalise('AUTH-4031?', 'Retention is 90 days.', evidence);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.refused).toBe(false);
      expect(res.value.citations).toHaveLength(1);
    }
  });
});
