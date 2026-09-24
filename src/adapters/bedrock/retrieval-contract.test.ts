// PARITY SUITE for RetrievalPort's two production adapters.
//
// `RetrievalPort` is the project's one real seam (ADR-0012): `BedrockRetrieval` (legacy managed KB)
// and `S3VectorsRetrieval` (the ADR-0017 target), one selected per deployment from
// RETRIEVAL_BACKEND. Until 2026-09-24 they disagreed on an error mode of that shared interface, and
// each had its OWN unit test pinning its OWN behaviour - so both suites were green while the two
// implementations contradicted each other. Cutover would have silently converted a 502 into a
// refusal for an unchanged corpus.
//
// Every test here drives BOTH adapters through the same scenario and asserts the same outcome. A
// future divergence fails here even when both per-adapter suites still pass, which is the only
// thing that makes "two production adapters behind one interface" a testable claim rather than an
// aspiration. See the contract note on RetrievalPort for the rules being pinned.
import { describe, it, expect } from 'vitest';
import { BedrockRetrieval } from './bedrock-retrieval.js';
import { S3VectorsRetrieval } from './s3-vectors-retrieval.js';
import type { RetrievalPort } from '../../modules/ports/retrieval-port.js';

const KB = 'kb-parity';
const MODEL = 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.test-model';

async function* streamOf(...events: unknown[]): AsyncIterable<unknown> {
  for (const e of events) yield e;
}

// Each entry builds the SAME upstream situation in whichever wire shape that engine speaks:
// AgenticRetrieveStream events for the legacy KB, a RetrieveAndGenerate body for S3 Vectors.
//
// One subtlety the first draft of this file got wrong, recorded so it is not re-introduced: the
// engines speak different APIs, so "a malformed response" is not the same BYTES on both sides.
// For S3 Vectors it is a RetrieveAndGenerate body with no `output` - that field is effectively
// always present, so its absence is a broken response. For the legacy engine the analogue is a
// stream that ends with NO result event; a result event carrying an EMPTY result set is the
// ordinary "found nothing" case and must stay a refusal. Building the legacy case as an empty
// result set made this suite report a divergence that was an artefact of the harness, not of the
// adapters. Parity is asserted on the SITUATION, not on a literal payload shape.
const ENGINES: ReadonlyArray<{
  name: string;
  answerWithoutReferences: () => RetrievalPort;
  malformedResponse: () => RetrievalPort;
  simpleWithNoMatches: () => RetrievalPort;
}> = [
  {
    name: 'BedrockRetrieval (legacy managed KB)',
    answerWithoutReferences: () =>
      new BedrockRetrieval(
        { async send() { return { stream: streamOf({ result: { results: [], generatedResponse: { answer: 'an unsupported claim' } } }) }; } },
        { knowledgeBaseId: KB },
      ),
    // Stream ends without ever producing a result event -> nothing usable arrived at all.
    malformedResponse: () =>
      new BedrockRetrieval(
        { async send() { return { stream: streamOf() }; } },
        { knowledgeBaseId: KB },
      ),
    simpleWithNoMatches: () =>
      new BedrockRetrieval(
        { async send() { return { retrievalResults: [] }; } },
        { knowledgeBaseId: KB },
      ),
  },
  {
    name: 'S3VectorsRetrieval (ADR-0017 target)',
    answerWithoutReferences: () =>
      new S3VectorsRetrieval(
        { async send() { return { sessionId: 's', output: { text: 'an unsupported claim' }, citations: [] }; } },
        { knowledgeBaseId: KB, modelArn: MODEL },
      ),
    // RetrieveAndGenerate body with neither `output` nor `citations` -> broken response.
    malformedResponse: () =>
      new S3VectorsRetrieval(
        { async send() { return { sessionId: 's' }; } },
        { knowledgeBaseId: KB, modelArn: MODEL },
      ),
    simpleWithNoMatches: () =>
      new S3VectorsRetrieval(
        { async send() { return { retrievalResults: [] }; } },
        { knowledgeBaseId: KB, modelArn: MODEL },
      ),
  },
];

describe('RetrievalPort: both production adapters agree on empty evidence', () => {
  for (const engine of ENGINES) {
    describe(engine.name, () => {
      // The case that diverged. An answer with nothing to cite is not a backend failure: the
      // service worked and simply found nothing citable. C1 forbids shipping it, so it becomes a
      // graceful refusal downstream - never a 502 telling the caller we are broken.
      it('an answer with ZERO references is refusal-eligible empty evidence, not an error', async () => {
        const res = await engine.answerWithoutReferences().retrieve({ text: 'q' }, 'answer');
        expect(res.ok, 'must not be an error').toBe(true);
        if (!res.ok) return;
        expect(res.value.passages).toEqual([]);
        expect(res.value.citations).toEqual([]);
        // Load-bearing: keeping the answer would let synthesise() return ungrounded prose, and
        // AnswerPolicy's empty-answer refusal would never fire.
        expect(res.value.generatedAnswer, 'the unsupported answer must be dropped').toBeUndefined();
        expect(res.value.trace?.some((t) => t.type === 'rag-no-references')).toBe(true);
      });

      // The other side of the line, so "return ok on empty" never generalises into swallowing a
      // genuinely malformed response. A response carrying nothing usable IS a backend failure.
      it('a response carrying nothing usable is a backend failure', async () => {
        const res = await engine.malformedResponse().retrieve({ text: 'q' }, 'answer');
        expect(res.ok, 'must be an error').toBe(false);
        if (res.ok) return;
        expect(res.error.kind).toBe('retrieval/backend-unavailable');
      });

      // And the ordinary case both engines must keep treating as a refusal, not a fault: the
      // corpus simply has no match. This is what the malformed-response rule must never swallow.
      it('the simple lane returns empty evidence when nothing matches', async () => {
        const res = await engine.simpleWithNoMatches().retrieve({ text: 'q' }, 'simple');
        expect(res.ok, 'no match is not an error').toBe(true);
        if (!res.ok) return;
        expect(res.value.passages).toEqual([]);
        expect(res.value.citations).toEqual([]);
      });
    });
  }
});
