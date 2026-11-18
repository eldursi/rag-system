// ConverseGeneration's own API mapping (ticket 16, D-100): the Converse request, the Rerank step,
// the Citation-marker contract and the retrieval trace. Shared Draft behaviour is in
// answer-generation-seam.test.ts. The 3 SDK calls are faked by command type: no AWS.
import { describe, it, expect } from 'vitest';
import { RetrieveCommand, RerankCommand } from '@aws-sdk/client-bedrock-agent-runtime';
import { ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { ConverseGeneration, parseCitationMarkers, type ConverseGenerationConfig } from './converse-generation.js';

const MODEL = 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.test-model';
const RERANKER = 'arn:aws:bedrock:eu-central-1::foundation-model/test-reranker';
const CONFIG: ConverseGenerationConfig = { knowledgeBaseId: 'kb-1', modelArn: MODEL, numberOfResults: 3, generationTemperature: 0.2, generationMaxTokens: 800 };

const result = (key: string, text: string, score: number) => ({
  content: { text },
  location: { s3Location: { uri: `s3://corpus/${key}` } },
  score,
});
const RETRIEVED = [result('a.md', 'Alpha text', 0.9), result('b.md', 'Beta text', 0.7), result('c.md', 'Gamma text', 0.5)];

// Records every command and answers per command type.
function fakeClient(answer: string, rerankOrder?: number[]) {
  const sent: unknown[] = [];
  const client = {
    async send(command: unknown): Promise<unknown> {
      sent.push(command);
      if (command instanceof RetrieveCommand) return { retrievalResults: RETRIEVED };
      if (command instanceof RerankCommand) return { results: (rerankOrder ?? []).map((index, i) => ({ index, relevanceScore: 1 - i / 10 })) };
      return { output: { message: { role: 'assistant', content: [{ text: answer }] } } };
    },
  };
  const of = <T>(type: new (...args: never[]) => T): T[] => sent.filter((c): c is T => c instanceof type);
  return { client, sent, of };
}

function adapter(answer: string, opts: { rerankOrder?: number[] } = {}) {
  const fake = fakeClient(answer, opts.rerankOrder);
  const generation = new ConverseGeneration(
    fake.client,
    fake.client,
    CONFIG,
    opts.rerankOrder ? { client: fake.client, modelArn: RERANKER } : undefined,
  );
  return { generation, ...fake };
}

describe('ConverseGeneration: the request', () => {
  it('retrieves top-k, then calls Converse on the configured model and settings with numbered Evidence', async () => {
    const { generation, of } = adapter('Alpha. [1]');
    await generation.generate({ text: 'what is alpha?' });
    expect(of(RetrieveCommand)[0]!.input.retrievalConfiguration?.vectorSearchConfiguration?.numberOfResults).toBe(3);
    const converse = of(ConverseCommand);
    expect(converse).toHaveLength(1);
    expect(converse[0]!.input.modelId).toBe(MODEL);
    expect(converse[0]!.input.inferenceConfig).toEqual({ temperature: 0.2, maxTokens: 800 });
    const prompt = converse[0]!.input.messages![0]!.content![0]!.text!;
    expect(prompt).toContain('[1]\nAlpha text');
    expect(prompt).toContain('[2]\nBeta text');
    expect(prompt).toContain('[3]\nGamma text');
    expect(prompt).toContain('what is alpha?');
    expect(converse[0]!.input.system![0]!.text).toMatch(/square brackets/);
  });

  it('sends no Rerank call when the reranker is off', async () => {
    const { generation, of } = adapter('Alpha. [1]');
    await generation.generate({ text: 'q' });
    expect(of(RerankCommand)).toHaveLength(0);
  });

  it('reranks with the configured reranker and numbers the Evidence in reranked order', async () => {
    const { generation, of } = adapter('Gamma. [1]', { rerankOrder: [2, 0, 1] });
    const res = await generation.generate({ text: 'q' });
    const rerank = of(RerankCommand)[0]!.input;
    expect(rerank.rerankingConfiguration?.bedrockRerankingConfiguration?.modelConfiguration?.modelArn).toBe(RERANKER);
    expect(rerank.sources?.map((s) => s.inlineDocumentSource?.textDocument?.text)).toEqual(['Alpha text', 'Beta text', 'Gamma text']);
    expect(of(ConverseCommand)[0]!.input.messages![0]!.content![0]!.text).toMatch(/\[1\]\nGamma text[\s\S]*\[2\]\nAlpha text/);
    // [1] is now Gamma: the cited Evidence and the trace follow the Retrieve index, not the prompt number.
    expect(res.ok && res.value.evidence.passages.map((p) => p.key)).toEqual(['c.md']);
    expect(res.ok && res.value.retrievalTrace.map((t) => t.cited)).toEqual([false, false, true]);
  });

  it('a Rerank with no results is a backend failure, not a silent fallback', async () => {
    const { generation, of } = adapter('Alpha. [1]', { rerankOrder: [] });
    const res = await generation.generate({ text: 'q' });
    expect(!res.ok && res.error.kind).toBe('retrieval/backend-unavailable');
    expect(of(ConverseCommand)).toHaveLength(0);
  });

  it('maps a Converse failure after a good Retrieve to a typed error', async () => {
    const client = {
      async send(command: unknown): Promise<unknown> {
        if (command instanceof RetrieveCommand) return { retrievalResults: RETRIEVED };
        throw Object.assign(new Error('slow down'), { name: 'ThrottlingException' });
      },
    };
    const res = await new ConverseGeneration(client, client, CONFIG).generate({ text: 'q' });
    expect(!res.ok && res.error.kind).toBe('retrieval/backend-unavailable');
  });
});

describe('ConverseGeneration: the Citation contract', () => {
  it('valid markers resolve: the Draft holds only the cited Evidence, without markers', async () => {
    const { generation } = adapter('Beta holds. [2] Alpha too. [1][2]');
    const res = await generation.generate({ text: 'q' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.text).toBe('Beta holds. Alpha too.');
    expect(res.value.evidence.passages.map((p) => p.key)).toEqual(['b.md', 'a.md']);
    expect(res.value.evidence.citations).toEqual([
      { startIndex: 0, endIndex: 11, passageRef: 0 },
      { startIndex: 11, endIndex: 22, passageRef: 1 },
      { startIndex: 11, endIndex: 22, passageRef: 0 },
    ]);
  });

  it('a repeated valid marker resolves to one Evidence entry', async () => {
    const { generation } = adapter('One. [1] Two. [1]');
    const res = await generation.generate({ text: 'q' });
    expect(res.ok && res.value.evidence.passages.map((p) => p.key)).toEqual(['a.md']);
  });

  for (const [label, answer] of [
    ['a marker beyond k', 'Alpha. [1] Delta. [4]'],
    ['marker [0]', 'Alpha. [0]'],
  ] as const) {
    it(`${label} makes the whole answer refusal-eligible`, async () => {
      const { generation } = adapter(answer);
      const res = await generation.generate({ text: 'q' });
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.value.text).toBe('');
      expect(res.value.evidence.passages).toEqual([]);
      expect(res.value.evidence.trace?.[0]?.type).toBe('converse-unknown-marker');
    });
  }

  it('an answer with no marker is refusal-eligible, and the trace still lists every result', async () => {
    const { generation } = adapter('The passages do not say.');
    const res = await generation.generate({ text: 'q' });
    expect(res.ok && res.value.text).toBe('');
    expect(res.ok && res.value.evidence.trace?.[0]?.type).toBe('rag-no-references');
    expect(res.ok && res.value.retrievalTrace).toEqual([
      { key: 'a.md', score: 0.9, cited: false },
      { key: 'b.md', score: 0.7, cited: false },
      { key: 'c.md', score: 0.5, cited: false },
    ]);
  });
});

// Retrieval recall@k (spec "Evaluation"): the trace carries EVERY Retrieve result with its score, in
// Retrieve order, with `cited` set - not only the cited subset that the Evidence carries.
describe('ConverseGeneration: the retrieval trace for recall@k', () => {
  it('lists every retrieved key with its score and cited flag', async () => {
    const { generation } = adapter('Beta. [2]');
    const res = await generation.generate({ text: 'q' });
    expect(res.ok && res.value.retrievalTrace).toEqual([
      { key: 'a.md', score: 0.9, cited: false },
      { key: 'b.md', score: 0.7, cited: true },
      { key: 'c.md', score: 0.5, cited: false },
    ]);
    expect(res.ok && res.value.evidence.passages).toEqual([{ text: 'Beta text', sourceUri: 's3://corpus/b.md', key: 'b.md', score: 0.7 }]);
  });
});

describe('parseCitationMarkers', () => {
  it('strips markers with the whitespace before them and spans the text since the previous marker', () => {
    expect(parseCitationMarkers('A. [1] B. [2]', 2)).toEqual({
      kind: 'cited',
      text: 'A. B.',
      citations: [
        { startIndex: 0, endIndex: 2, marker: 1 },
        { startIndex: 2, endIndex: 5, marker: 2 },
      ],
    });
  });

  it('keeps text after the last marker', () => {
    expect(parseCitationMarkers('A [1], then B.', 1)).toMatchObject({ kind: 'cited', text: 'A, then B.' });
  });

  it('reports every unknown marker, even next to valid ones', () => {
    expect(parseCitationMarkers('A [1][7] B [9]', 3)).toEqual({ kind: 'unknown-marker', markers: [7, 9] });
  });

  it('treats bracketed non-numbers and an empty answer as no marker', () => {
    expect(parseCitationMarkers('See [docs] and [1a].', 3)).toEqual({ kind: 'no-marker' });
    expect(parseCitationMarkers('', 3)).toEqual({ kind: 'no-marker' });
  });
});
