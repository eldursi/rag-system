// Seam suite for AnswerGenerationPort's production adapters (ADR-0012): ConverseGeneration and
// S3VectorsRetrieval. Every test drives every adapter through the same situation and asserts the
// same Draft, so a divergence fails here even when each per-adapter suite still passes. Per-adapter
// suites test only their own API mapping.
import { describe, it, expect } from 'vitest';
import { S3VectorsRetrieval } from './s3-vectors-retrieval.js';
import { ConverseGeneration } from './converse-generation.js';
import { RetrieveCommand } from '@aws-sdk/client-bedrock-agent-runtime';
import type { AnswerGenerationPort } from '../../modules/ports/answer-generation-port.js';
import { TEST_MODEL_ARN as MODEL, failingClient } from '../test-support/clients.js';

const KB = 'kb-seam';
const ANSWER = 'The deploy freeze starts Friday.';
const SOURCE = 's3://corpus-bucket/gitlab/policy.md';

const throwing = (name: string) => failingClient(name, `${name} boom`);

// Each entry builds the SAME upstream situation in whichever wire shape that engine speaks.
// "A malformed response" is not the same BYTES on both sides: for S3 Vectors it is a
// RetrieveAndGenerate body with no `output`. The suite asserts on the SITUATION, not on a literal
// payload shape.
//
// For Converse the 2 calls are faked by command: `Retrieve` and Converse (Rerank is off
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
    name: 'S3VectorsRetrieval (RetrieveAndGenerate, the rollback)',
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
    name: 'ConverseGeneration (Retrieve + Converse, the default)',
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
      // nothing citable, and an uncited answer must not ship, so it becomes a graceful refusal downstream.
      it('an answer with ZERO references is a refusal-eligible Draft, not an error', async () => {
        const res = await adapter.answerWithoutReferences().generate({ text: 'q' });
        expect(res.ok, 'must not be an error').toBe(true);
        if (!res.ok) return;
        // Load-bearing: keeping the text would ship ungrounded prose; '' makes the Answer policy refuse.
        expect(res.value.text, 'the unsupported answer must be dropped').toBe('');
        expect(res.value.evidence.passages).toEqual([]);
        expect(res.value.evidence.citations).toEqual([]);
        expect(res.value.evidence.trace?.some((t) => t.type === 'no-evidence')).toBe(true);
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
