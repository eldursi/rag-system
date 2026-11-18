// SEAM SUITE for AnswerGenerationPort's production adapters (ticket 47, D-68).
//
// Answer generation is the project's real seam (ADR-0012): `BedrockRetrieval` (legacy managed KB,
// deleted by ticket 25) and `S3VectorsRetrieval` (RetrieveAndGenerate, the ADR-0017 target) today;
// the Converse adapter (ticket 16, D-100) is on this list too. It replaces the D-37 parity suite: until
// 2026-09-24 the two engines disagreed on an error mode, and each had its own unit test pinning its
// own behaviour, so both suites were green while the implementations contradicted each other.
//
// Every test here drives EVERY adapter through the same situation and asserts the same Draft. A
// future divergence fails here even when each per-adapter suite still passes. Per-adapter suites
// test only their own API mapping.
import { describe, it, expect } from 'vitest';
import { BedrockRetrieval } from './bedrock-retrieval.js';
import { S3VectorsRetrieval } from './s3-vectors-retrieval.js';
import { ConverseGeneration } from './converse-generation.js';
import { RetrieveCommand } from '@aws-sdk/client-bedrock-agent-runtime';
import type { AnswerGenerationPort } from '../../modules/ports/answer-generation-port.js';

const KB = 'kb-seam';
const MODEL = 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.test-model';
const ANSWER = 'The deploy freeze starts Friday.';
const SOURCE = 's3://corpus-bucket/gitlab/policy.md';

async function* streamOf(...events: unknown[]): AsyncIterable<unknown> {
  for (const e of events) yield e;
}

function throwing(name: string) {
  return {
    async send(): Promise<unknown> {
      throw Object.assign(new Error(`${name} boom`), { name });
    },
  };
}

// Each entry builds the SAME upstream situation in whichever wire shape that engine speaks:
// AgenticRetrieveStream events for the legacy KB, a RetrieveAndGenerate body for S3 Vectors.
//
// "A malformed response" is not the same BYTES on both sides. For S3 Vectors it is a
// RetrieveAndGenerate body with no `output`. For the legacy engine it is a stream that ends with NO
// result event; a result event with an EMPTY result set is the ordinary "found nothing" case.
// The suite asserts on the SITUATION, not on a literal payload shape.
//
// For Converse (ticket 16) the 2 calls are faked by command: `Retrieve` and Converse (Rerank is off
// here; its own tests are in converse-generation.test.ts). "An answer with zero references" is a
// Retrieve that finds nothing: the adapter then calls no model. The citation span is the one value
// that differs per engine: RetrieveAndGenerate reports its own span; Converse spans the answer text
// before the marker. So each entry states its span; everything else in the Draft is shared.
function converseFake(retrieved: unknown[], converse: unknown) {
  return {
    async send(command: unknown): Promise<unknown> {
      return command instanceof RetrieveCommand ? { retrievalResults: retrieved } : converse;
    },
  };
}
const FREEZE_RESULT = { content: { text: 'Freeze policy text' }, location: { s3Location: { uri: SOURCE } }, metadata: { title: 'Policy' } };
const converse = (client: { send(c: unknown): Promise<unknown> }) =>
  new ConverseGeneration(client, client, { knowledgeBaseId: KB, modelArn: MODEL });

const ADAPTERS: ReadonlyArray<{
  name: string;
  citedSpan: { startIndex: number; endIndex: number };
  citedAnswer: () => AnswerGenerationPort;
  answerWithoutReferences: () => AnswerGenerationPort;
  malformedResponse: () => AnswerGenerationPort;
  failing: (sdkErrorName: string) => AnswerGenerationPort;
}> = [
  {
    name: 'BedrockRetrieval (legacy managed KB)',
    citedSpan: { startIndex: 4, endIndex: 16 },
    citedAnswer: () =>
      new BedrockRetrieval(
        {
          async send() {
            return {
              stream: streamOf({
                result: {
                  results: [{ content: { text: 'Freeze policy text' }, metadata: { _source_uri: SOURCE, _document_title: 'Policy' } }],
                  generatedResponse: { answer: ANSWER, citations: [{ startIndex: 4, endIndex: 16, references: [{ resultIndex: 0 }] }] },
                },
              }),
            };
          },
        },
        { knowledgeBaseId: KB },
      ),
    answerWithoutReferences: () =>
      new BedrockRetrieval(
        { async send() { return { stream: streamOf({ result: { results: [], generatedResponse: { answer: 'an unsupported claim' } } }) }; } },
        { knowledgeBaseId: KB },
      ),
    malformedResponse: () => new BedrockRetrieval({ async send() { return { stream: streamOf() }; } }, { knowledgeBaseId: KB }),
    failing: (name) => new BedrockRetrieval(throwing(name), { knowledgeBaseId: KB }),
  },
  {
    name: 'S3VectorsRetrieval (RetrieveAndGenerate, ADR-0017 target)',
    citedSpan: { startIndex: 4, endIndex: 16 },
    citedAnswer: () =>
      new S3VectorsRetrieval(
        {
          async send() {
            return {
              sessionId: 's',
              output: { text: ANSWER },
              citations: [
                {
                  generatedResponsePart: { textResponsePart: { span: { start: 4, end: 16 } } },
                  retrievedReferences: [
                    { content: { text: 'Freeze policy text' }, location: { s3Location: { uri: SOURCE } }, metadata: { title: 'Policy' } },
                  ],
                },
              ],
            };
          },
        },
        { knowledgeBaseId: KB, modelArn: MODEL },
      ),
    answerWithoutReferences: () =>
      new S3VectorsRetrieval(
        { async send() { return { sessionId: 's', output: { text: 'an unsupported claim' }, citations: [] }; } },
        { knowledgeBaseId: KB, modelArn: MODEL },
      ),
    malformedResponse: () => new S3VectorsRetrieval({ async send() { return { sessionId: 's' }; } }, { knowledgeBaseId: KB, modelArn: MODEL }),
    failing: (name) => new S3VectorsRetrieval(throwing(name), { knowledgeBaseId: KB, modelArn: MODEL }),
  },
  {
    name: 'ConverseGeneration (Retrieve + Converse, ticket 16 experiment)',
    citedSpan: { startIndex: 0, endIndex: ANSWER.length },
    citedAnswer: () =>
      converse(converseFake([FREEZE_RESULT], { output: { message: { role: 'assistant', content: [{ text: `${ANSWER} [1]` }] } } })),
    answerWithoutReferences: () => converse(converseFake([], { output: { message: { content: [{ text: 'an unsupported claim' }] } } })),
    malformedResponse: () => converse(converseFake([FREEZE_RESULT], {})),
    failing: (name) => converse(throwing(name)),
  },
];

describe('AnswerGenerationPort: every production adapter returns the same Draft', () => {
  for (const adapter of ADAPTERS) {
    describe(adapter.name, () => {
      it('a cited answer becomes a Draft: text, keyed Evidence and a cited retrieval trace', async () => {
        const res = await adapter.citedAnswer().generate({ text: 'when is the freeze?' });
        expect(res.ok).toBe(true);
        if (!res.ok) return;
        expect(res.value.text).toBe(ANSWER);
        expect(res.value.evidence.passages).toEqual([
          { text: 'Freeze policy text', sourceUri: SOURCE, key: 'gitlab/policy.md', title: 'Policy' },
        ]);
        expect(res.value.evidence.citations).toEqual([{ ...adapter.citedSpan, passageRef: 0 }]);
        // Neither path returns a score for a cited reference here; `score` is absent, not 0.
        expect(res.value.retrievalTrace).toEqual([{ key: 'gitlab/policy.md', cited: true }]);
      });

      // An answer with nothing to cite is not a backend failure: the service worked and found
      // nothing citable. C1 forbids shipping it, so it becomes a graceful refusal downstream.
      it('an answer with ZERO references is a refusal-eligible Draft, not an error', async () => {
        const res = await adapter.answerWithoutReferences().generate({ text: 'q' });
        expect(res.ok, 'must not be an error').toBe(true);
        if (!res.ok) return;
        // Load-bearing: keeping the text would ship ungrounded prose; '' makes the Answer policy refuse.
        expect(res.value.text, 'the unsupported answer must be dropped').toBe('');
        expect(res.value.evidence.passages).toEqual([]);
        expect(res.value.evidence.citations).toEqual([]);
        expect(res.value.evidence.trace?.some((t) => t.type === 'rag-no-references')).toBe(true);
        expect(res.value.retrievalTrace).toEqual([]);
      });

      // The other side of the line, so "ok on empty" never swallows a genuinely malformed response.
      it('a response carrying nothing usable is a backend failure', async () => {
        const res = await adapter.malformedResponse().generate({ text: 'q' });
        expect(!res.ok && res.error.kind).toBe('retrieval/backend-unavailable');
      });

      // One failure vocabulary across engines (AGENTS.md rule 4): SDK errors become typed values.
      for (const [name, kind] of [
        ['ValidationException', 'retrieval/invalid-query'],
        ['AccessDeniedException', 'retrieval/permanent'],
        ['TimeoutError', 'retrieval/timeout'],
        ['ThrottlingException', 'retrieval/backend-unavailable'],
      ] as const) {
        it(`maps a thrown ${name} to ${kind}`, async () => {
          const res = await adapter.failing(name).generate({ text: 'q' });
          expect(!res.ok && res.error.kind).toBe(kind);
        });
      }
    });
  }
});
