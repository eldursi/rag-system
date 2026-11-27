// Knowledge Base retrieval module tests (ticket 47): the ONE mapping from Knowledge Base results to
// Passages, plus the Retrieve call the Converse adapter (ticket 16) builds on. Mock client, zero
// live AWS calls.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { RetrieveCommand } from '@aws-sdk/client-bedrock-agent-runtime';
import { objectKey, retrieve, toPassage, vectorSearchConfiguration } from './knowledge-base-retrieval.js';

const SETTINGS = { knowledgeBaseId: 'kb-s3v' } as const;

function clientReturning(response: unknown, sent: unknown[] = []) {
  return {
    async send(command: unknown): Promise<unknown> {
      sent.push(command);
      if (response instanceof Error) throw response;
      return response;
    },
  };
}

function namedError(name: string): Error {
  const e = new Error(`${name} boom`);
  e.name = name;
  return e;
}

describe('toPassage: one mapping for Retrieve results and RetrieveAndGenerate references', () => {
  // Live defect D2 (2026-11-26): the link is the page URL from the metadata `url`, not the S3 location,
  // or the chat shows a citation with no link and repeats the cited page under "Related pages".
  it('maps text, the page URL as sourceUri, title and the object key from the location', () => {
    expect(
      toPassage({
        content: { text: 'passage one' },
        location: { type: 'S3', s3Location: { uri: 's3://corpus/gitlab/doc1.md' } },
        metadata: { title: 'Doc One', url: 'https://gitlab/doc1' },
      }),
    ).toEqual({ text: 'passage one', sourceUri: 'https://gitlab/doc1', key: 'gitlab/doc1.md', title: 'Doc One' });
  });

  it('keeps the S3 location as sourceUri only when the metadata file has no url', () => {
    expect(
      toPassage({ content: { text: 'p' }, location: { type: 'S3', s3Location: { uri: 's3://corpus/gitlab/doc1.md' } } }),
    ).toEqual({ text: 'p', sourceUri: 's3://corpus/gitlab/doc1.md', key: 'gitlab/doc1.md' });
  });

  it('takes the key from the metadata file source URI when location is absent and a url exists', () => {
    expect(
      toPassage({ content: { text: 'p' }, metadata: { 'x-amz-bedrock-kb-source-uri': 's3://corpus/cal.md', url: 'https://gitlab/cal' } }),
    ).toEqual({ text: 'p', sourceUri: 'https://gitlab/cal', key: 'cal.md' });
  });

  it('carries the score when the API returns one (Retrieve), and omits it when it does not', () => {
    expect(toPassage({ content: { text: 'p' }, location: { type: 'S3', s3Location: { uri: 's3://b/k.md' } }, score: 0.82 }).score).toBe(0.82);
    expect(toPassage({ content: { text: 'p' }, location: { type: 'S3', s3Location: { uri: 's3://b/k.md' } } })).not.toHaveProperty('score');
  });

  it('falls back to metadata for the source when location is absent', () => {
    expect(toPassage({ content: { text: 'p' }, metadata: { 'x-amz-bedrock-kb-source-uri': 's3://corpus/cal.md' } })).toEqual({
      text: 'p',
      sourceUri: 's3://corpus/cal.md',
      key: 'cal.md',
    });
    expect(toPassage({ content: { text: 'p' }, metadata: { url: 'https://gitlab/doc' } }).sourceUri).toBe('https://gitlab/doc');
  });

  it('surfaces modified_at as modifiedAt, tolerant of a numeric string', () => {
    expect(toPassage({ content: { text: 'p' }, metadata: { modified_at: 1717200000 } }).modifiedAt).toBe(1717200000);
    expect(toPassage({ content: { text: 'p' }, metadata: { modified_at: '1700000000' } }).modifiedAt).toBe(1700000000);
    expect(toPassage({ content: { text: 'p' }, metadata: { modified_at: 'soon' } })).not.toHaveProperty('modifiedAt');
  });

  it('has no source and no key when the result names none', () => {
    expect(toPassage({ content: { text: 'p' } })).toEqual({ text: 'p' });
  });
});

describe('objectKey', () => {
  it('is the S3 object key for an s3:// URI and the URI itself otherwise', () => {
    expect(objectKey('s3://bucket/gitlab-sections/a/b.md')).toBe('gitlab-sections/a/b.md');
    expect(objectKey('https://confluence/page/1')).toBe('https://confluence/page/1');
  });
});

describe('vectorSearchConfiguration', () => {
  it('defaults to top-12 with the deprecation filter (slice 5)', () => {
    expect(vectorSearchConfiguration(SETTINGS)).toEqual({
      numberOfResults: 12,
      filter: { notEquals: { key: 'deprecated', value: true } },
    });
  });

  it('omits the filter when suppressDeprecated is false', () => {
    expect(vectorSearchConfiguration({ ...SETTINGS, numberOfResults: 30, suppressDeprecated: false })).toEqual({ numberOfResults: 30 });
  });
});

// Moved from retrieval-parameters.contract.test.ts (D-83). The adapter defaults are never reached in
// production: `numberOfResults` and `suppressDeprecated` are required fields of the reviewed config
// and flow through CDK context into the query Lambda. On 2026-09-24 that file was committed by
// accident with numberOfResults 20 / suppressDeprecated false, and every test stayed green.
// `suppressDeprecated: false` turns off the ADR-0010 deprecation filter in production, so a change
// here must be deliberate.
describe('the reviewed production config', () => {
  const production = JSON.parse(
    readFileSync(new URL('../../../deployment/production.json', import.meta.url), 'utf8'),
  ) as { context: { numberOfResults: number; suppressDeprecated: boolean } };

  it('deploys with deprecation suppression ON', () => {
    expect(production.context.suppressDeprecated).toBe(true);
  });

  it('deploys the reviewed breadth of 12', () => {
    expect(production.context.numberOfResults).toBe(12);
  });
});

describe('retrieve (plain Retrieve, the base of the Converse path)', () => {
  it('sends RetrieveCommand with the vector search configuration and maps every result', async () => {
    const sent: unknown[] = [];
    const res = await retrieve(
      clientReturning(
        {
          retrievalResults: [
            { content: { text: 'one' }, location: { s3Location: { uri: 's3://corpus/1.md' } }, score: 0.9 },
            { content: { text: 'two' }, location: { s3Location: { uri: 's3://corpus/2.md' } }, score: 0.4 },
          ],
        },
        sent,
      ),
      { ...SETTINGS, numberOfResults: 30 },
      { text: 'q' },
    );
    expect(res).toEqual({
      ok: true,
      value: [
        { text: 'one', sourceUri: 's3://corpus/1.md', key: '1.md', score: 0.9 },
        { text: 'two', sourceUri: 's3://corpus/2.md', key: '2.md', score: 0.4 },
      ],
    });
    const cmd = sent[0] as RetrieveCommand;
    expect(cmd).toBeInstanceOf(RetrieveCommand);
    expect(cmd.input.knowledgeBaseId).toBe('kb-s3v');
    expect(cmd.input.retrievalQuery?.text).toBe('q');
    expect(cmd.input.retrievalConfiguration?.vectorSearchConfiguration).toEqual({
      numberOfResults: 30,
      filter: { notEquals: { key: 'deprecated', value: true } },
    });
  });

  // Moved from retrieval-parameters.contract.test.ts (D-83): the request that leaves the process
  // with no overrides carries the ADR-0010 deprecation filter, not only the helper's return value.
  it('sends top-12 with the deprecation filter when nothing overrides the defaults', async () => {
    const sent: unknown[] = [];
    await retrieve(clientReturning({ retrievalResults: [] }, sent), SETTINGS, { text: 'q' });
    expect((sent[0] as RetrieveCommand).input.retrievalConfiguration?.vectorSearchConfiguration).toEqual({
      numberOfResults: 12,
      filter: { notEquals: { key: 'deprecated', value: true } },
    });
  });

  it('returns no passages, not an error, when nothing matches', async () => {
    expect(await retrieve(clientReturning({ retrievalResults: [] }), SETTINGS, { text: 'q' })).toEqual({ ok: true, value: [] });
  });

  const cases = [
    ['ValidationException', 'retrieval/invalid-query'],
    ['AccessDeniedException', 'retrieval/permanent'],
    ['ResourceNotFoundException', 'retrieval/permanent'],
    ['ServiceQuotaExceededException', 'retrieval/permanent'],
    ['TimeoutError', 'retrieval/timeout'],
    ['ThrottlingException', 'retrieval/backend-unavailable'],
  ] as const;
  for (const [name, kind] of cases) {
    it(`maps ${name} to ${kind} without throwing`, async () => {
      const res = await retrieve(clientReturning(namedError(name)), SETTINGS, { text: 'q' });
      expect(!res.ok && res.error.kind).toBe(kind);
    });
  }
});
