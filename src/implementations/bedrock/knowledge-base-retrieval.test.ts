// Knowledge Base retrieval: the one mapping from Knowledge Base results to Passages.
// The error mapping is in answer-generation-fake-contract.test.ts.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { objectKey, toPassage } from './knowledge-base-retrieval.js';

describe('toPassage: one mapping for Knowledge Base results', () => {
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

  it('carries the score when the retriever has one, and omits it when it does not', () => {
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

// The implementation defaults are never reached in production: `numberOfResults` and `suppressDeprecated`
// are required fields of the reviewed config. `suppressDeprecated: false` turns off the deprecation
// filter (ADR-0010) in production, so a change here must be deliberate.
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
