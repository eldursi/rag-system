// HybridRetrieval: 1 embedding call, 1 QueryVectors call with a vector and a keyword part,
// results mapped to Passages exactly as the KB `Retrieve` results are. The 2 SDK calls are faked by
// command type: no AWS. The vector fixture copies a real dev vector (list-vectors, 2026-11-26).
import { describe, it, expect } from 'vitest';
import { InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { QueryVectorsCommand } from '@aws-sdk/client-s3vectors';
import { hybridRetriever, type HybridSettings } from './hybrid-retrieval.js';
import { EMBEDDING_DIMENSIONS } from '../../../contracts/runtime-constants.js';
import { namedError as named } from '../test-support/clients.js';

const SETTINGS: HybridSettings = {
  indexArn: 'arn:aws:s3vectors:eu-west-1:111122223333:bucket/vb/index/ix',
  embeddingModelArn: 'arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0',
  numberOfResults: 12,
};
const EMBEDDING = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => i / EMBEDDING_DIMENSIONS);

// A real Confluence vector from the dev index (text shortened; the parent text in the KB metadata
// is cut, it is not read).
const VECTOR = {
  key: '46911093-ac28-4a4d-958e-0b8a34a36ecb',
  scores: { fused: 0.0328, vectorDistance: 0.41 },
  metadata: {
    'x-amz-bedrock-kb-data-source-id': '2XPYSEZSOR',
    source: 'confluence',
    'x-amz-bedrock-kb-source-file-modality': 'TEXT',
    title: 'Payments platform ports and endpoints',
    AMAZON_BEDROCK_TEXT: '| ledger-service | gRPC | 7443 | Order postings from checkout-api |',
    deprecated: false,
    url: 'https://meridian.atlassian.net/wiki/spaces/ENG/pages/98001/Payments+platform+ports+and+endpoints',
    space: 'ENG',
    modified_at: 1790932440.0,
    page_id: '98001',
    version: '7',
    AMAZON_BEDROCK_METADATA: JSON.stringify({
      text: null, author: null, createDate: '2026-11-26T15:17:48Z',
      source: { sourceLocation: 's3://corpus-bucket/confluence/ENG/98001.html', sourceType: null },
      parentText: 'Payments platform ports and endpoints ...',
    }),
  },
};

function fakeClients(opts: { vectors?: unknown[]; queryError?: (input: { queryTexts?: unknown }) => Error | undefined } = {}) {
  const sent: unknown[] = [];
  const client = {
    async send(command: unknown): Promise<unknown> {
      sent.push(command);
      if (command instanceof InvokeModelCommand) {
        return { body: new TextEncoder().encode(JSON.stringify({ embedding: EMBEDDING, inputTextTokenCount: 9 })) };
      }
      if (command instanceof QueryVectorsCommand) {
        const error = opts.queryError?.(command.input as { queryTexts?: unknown });
        if (error) throw error;
        return { vectors: opts.vectors ?? [VECTOR], distanceMetric: 'cosine' };
      }
      throw new Error('unexpected command');
    },
  };
  const of = <T>(type: new (...args: never[]) => T): T[] => sent.filter((c): c is T => c instanceof type);
  return { client, of };
}

const QUESTION = { text: 'which port does ledger-service use for gRPC?' };

describe('hybridRetriever', () => {
  it('embeds the question once with the KB embedding model (1024 dims, normalised)', async () => {
    const fake = fakeClients();
    await hybridRetriever(fake.client, fake.client, SETTINGS)(QUESTION);
    const [invoke] = fake.of(InvokeModelCommand);
    expect(fake.of(InvokeModelCommand)).toHaveLength(1);
    expect(invoke!.input.modelId).toBe(SETTINGS.embeddingModelArn);
    expect(JSON.parse(new TextDecoder().decode(invoke!.input.body as Uint8Array))).toEqual({ inputText: QUESTION.text, dimensions: 1024, normalize: true });
  });

  it('sends 1 hybrid QueryVectors: vector + keyword part on the chunk text, deprecated filtered out', async () => {
    const fake = fakeClients();
    await hybridRetriever(fake.client, fake.client, SETTINGS)(QUESTION);
    const [query] = fake.of(QueryVectorsCommand);
    expect(fake.of(QueryVectorsCommand)).toHaveLength(1);
    expect(query!.input).toEqual({
      indexArn: SETTINGS.indexArn,
      topK: 12,
      queryVector: { float32: EMBEDDING },
      queryTexts: [{ text: QUESTION.text, metadataKey: 'AMAZON_BEDROCK_TEXT' }],
      filter: { deprecated: { $ne: true } },
      returnMetadata: true,
      returnScores: true,
    });
  });

  it('omits the filter when deprecated pages are not suppressed', async () => {
    const fake = fakeClients();
    await hybridRetriever(fake.client, fake.client, { ...SETTINGS, suppressDeprecated: false })(QUESTION);
    expect(fake.of(QueryVectorsCommand)[0]!.input.filter).toBeUndefined();
  });

  it('cuts the keyword text to the 1,024-character limit, but embeds the whole question', async () => {
    const fake = fakeClients();
    const long = { text: 'x'.repeat(1500) };
    await hybridRetriever(fake.client, fake.client, SETTINGS)(long);
    expect(fake.of(QueryVectorsCommand)[0]!.input.queryTexts![0]!.text).toHaveLength(1024);
    expect(JSON.parse(new TextDecoder().decode(fake.of(InvokeModelCommand)[0]!.input.body as Uint8Array)).inputText).toHaveLength(1500);
  });

  it('maps a vector to the same Passage a KB Retrieve result gives: page URL link, S3 key, title, text, fused score', async () => {
    const fake = fakeClients();
    const out = await hybridRetriever(fake.client, fake.client, SETTINGS)(QUESTION);
    expect(out).toEqual({
      ok: true,
      value: {
        passages: [{
          text: '| ledger-service | gRPC | 7443 | Order postings from checkout-api |',
          sourceUri: 'https://meridian.atlassian.net/wiki/spaces/ENG/pages/98001/Payments+platform+ports+and+endpoints',
          key: 'confluence/ENG/98001.html',
          title: 'Payments platform ports and endpoints',
          modifiedAt: 1790932440,
          score: 0.0328,
        }],
      },
    });
  });

  it('keeps the S3 location as the link when a vector has no page URL, and survives unreadable KB metadata', async () => {
    const noUrl = { ...VECTOR, metadata: { ...VECTOR.metadata, url: undefined } };
    const broken = { ...VECTOR, key: 'k2', metadata: { ...VECTOR.metadata, AMAZON_BEDROCK_METADATA: '{not json' } };
    const fake = fakeClients({ vectors: [noUrl, broken] });
    const out = await hybridRetriever(fake.client, fake.client, SETTINGS)(QUESTION);
    if (!out.ok) throw new Error('expected ok');
    expect(out.value.passages[0]!.sourceUri).toBe('s3://corpus-bucket/confluence/ENG/98001.html');
    expect(out.value.passages[1]!.sourceUri).toBe(VECTOR.metadata.url);
    expect(out.value.passages[1]!.key).toBe(VECTOR.metadata.url);
  });

  it('returns no passages, not an error, when nothing matches', async () => {
    const fake = fakeClients({ vectors: [] });
    expect(await hybridRetriever(fake.client, fake.client, SETTINGS)(QUESTION)).toEqual({ ok: true, value: { passages: [] } });
  });

  it('falls back to a vector-only query, and says so, while the full-text field is still building', async () => {
    const fake = fakeClients({
      queryError: (input) => (input.queryTexts ? named('ValidationException', 'Text search configuration for metadata key AMAZON_BEDROCK_TEXT is BUILDING') : undefined),
    });
    const out = await hybridRetriever(fake.client, fake.client, SETTINGS)(QUESTION);
    const queries = fake.of(QueryVectorsCommand);
    expect(queries).toHaveLength(2);
    expect(queries[1]!.input.queryTexts).toBeUndefined();
    expect(queries[1]!.input.returnDistance).toBe(true);
    expect(out.ok && out.value).toMatchObject({ fallback: true });
    expect(out.ok && out.value.passages).toHaveLength(1);
  });

  it('does not fall back on any other validation error', async () => {
    const fake = fakeClients({ queryError: () => named('ValidationException', 'topK must be at most 100') });
    const out = await hybridRetriever(fake.client, fake.client, SETTINGS)(QUESTION);
    expect(fake.of(QueryVectorsCommand)).toHaveLength(1);
    expect(out).toEqual({ ok: false, error: { kind: 'retrieval/invalid-query', message: 'topK must be at most 100' } });
  });

  it('maps a missing index to a permanent error, and a throttle to a transient one', async () => {
    const missing = fakeClients({ queryError: () => named('NotFoundException', 'index not found') });
    expect(await hybridRetriever(missing.client, missing.client, SETTINGS)(QUESTION)).toEqual({ ok: false, error: { kind: 'retrieval/permanent', message: 'index not found' } });
    const busy = fakeClients({ queryError: () => named('TooManyRequestsException', 'slow down') });
    expect(await hybridRetriever(busy.client, busy.client, SETTINGS)(QUESTION)).toEqual({ ok: false, error: { kind: 'retrieval/backend-unavailable', message: 'slow down' } });
  });

  it('fails as a backend error when the embedding reply has no vector', async () => {
    const client = { async send() { return { body: new TextEncoder().encode('{}') }; } };
    const out = await hybridRetriever(client, client, SETTINGS)(QUESTION);
    expect(out.ok).toBe(false);
    expect(!out.ok && out.error.kind).toBe('retrieval/backend-unavailable');
  });
});
