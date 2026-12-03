// Twin of test_content.py. GitLab content: normalization, front matter, identifiers, keys and the
// metadata file (I1). Also `titleFor` and `inScope`, from gitlab_client.py.
import { describe, expect, it } from 'vitest';
import { contentSha } from '../core/formats.js';
import { contentTypeFor, metadataKey } from '../core/engine-state.js';
import {
  buildMetadata, cleanMarkdown, documentFor, inScope, normalize, parseFrontMatter, parseIdentifiers, s3KeyFor, titleFor,
  type SourceDoc,
} from '../core/gitlab-content.js';

const sourceDoc = (content: string): SourceDoc =>
  ({ path: 'p.md', repo: 'r', commitSha: 'sha', content, url: 'http://u', title: 'Title' });

describe('TestNormalizeAndSha', () => {
  it('crlf and trailing whitespace do not change sha', () => {
    // I1: cosmetic differences give the SAME body SHA, or the KB re-embeds for nothing.
    const a = cleanMarkdown('# Title\r\nhello world  \r\n\r\n\r\n');
    const b = cleanMarkdown('# Title\nhello world\n');
    expect(contentSha(a)).toBe(contentSha(b));
  });

  it('real content change changes sha', () => {
    expect(contentSha(cleanMarkdown('hello'))).not.toBe(contentSha(cleanMarkdown('hello!')));
  });

  it('empty body normalizes to empty', () => {
    expect(normalize('\n\n  \n')).toBe('');
  });
});

describe('TestFrontMatter', () => {
  it('parses title and strips block from body', () => {
    const { meta, body } = parseFrontMatter('---\ntitle: Deploy Runbook\n---\n# Deploy\nsteps');
    expect(meta.get('title')).toBe('Deploy Runbook');
    expect(body.startsWith('# Deploy')).toBe(true);
    expect(body).not.toContain('title:');
  });

  it('no front matter returns body unchanged', () => {
    const { meta, body } = parseFrontMatter('# Just a doc\ntext');
    expect(meta).toEqual(new Map());
    expect(body).toBe('# Just a doc\ntext');
  });

  it('unterminated fence is treated as body', () => {
    const md = '---\ntitle: x\n# no closing fence';
    const { meta, body } = parseFrontMatter(md);
    expect(meta).toEqual(new Map());
    expect(body).toBe(md);
  });

  it('crlf front matter is parsed', () => {
    const { meta, body } = parseFrontMatter('---\r\ntitle: X\r\n---\r\n# body');
    expect(meta.get('title')).toBe('X');
    expect(body).toBe('# body');
  });

  it('bom front matter is parsed', () => {
    expect(parseFrontMatter('﻿---\ntitle: Y\n---\nbody').meta.get('title')).toBe('Y');
  });

  it('horizontal rule in body is not a false fence', () => {
    // A '---' line inside the body is not the closing fence (exact-line match).
    const { meta, body } = parseFrontMatter('---\ntitle: Z\n---\nintro\n---\nmore');
    expect(meta.get('title')).toBe('Z');
    expect(body).toContain('more');
  });

  it('front matter excluded from body sha', () => {
    // A title-only change does NOT change the body SHA: front matter is not embedded content.
    expect(contentSha(cleanMarkdown('---\ntitle: A\n---\nbody'))).toBe(contentSha(cleanMarkdown('---\ntitle: B\n---\nbody')));
  });

  it('a front matter key named like an object property is plain data', () => {
    const { meta } = parseFrontMatter('---\n__proto__: x\nconstructor: y\n---\nbody');
    expect(meta.get('__proto__')).toBe('x');
    expect(meta.get('constructor')).toBe('y');
  });
});

describe('TestIdentifiers', () => {
  it('parses known kinds and drops unknown', () => {
    expect(parseIdentifiers('service-repo:payments, route:/checkout, bogus:thing'))
      .toEqual([{ kind: 'service-repo', value: 'payments' }, { kind: 'route', value: '/checkout' }]);
  });

  it('dedupes preserving order', () => {
    expect(parseIdentifiers('jira-key:ABC-1, jira-key:ABC-1, feature-flag:new'))
      .toEqual([{ kind: 'jira-key', value: 'ABC-1' }, { kind: 'feature-flag', value: 'new' }]);
  });
});

describe('TestKeysAndMetadata', () => {
  it('s3 key includes repo to avoid collisions', () => {
    expect(s3KeyFor('team/repo', 'docs/x.md')).toBe('gitlab/team/repo/docs/x.md');
    expect(metadataKey('gitlab/a.md')).toBe('gitlab/a.md.metadata.json');
  });

  it('metadata file uses the typed attribute form', () => {
    // The typed metadataAttributes form the managed S3 connector requires (not a flat map).
    expect(buildMetadata(sourceDoc('x'))).toContain('"source":{"value":{"stringValue":"gitlab","type":"STRING"}}');
  });

  it('each written key has its content type', () => {
    expect(contentTypeFor('gitlab/r/A.MD')).toBe('text/markdown; charset=utf-8');
    expect(contentTypeFor('confluence/ENG/1.html')).toBe('text/html; charset=utf-8');
    expect(contentTypeFor('gitlab/r/a.md.metadata.json')).toBe('application/json');
    expect(() => contentTypeFor('gitlab/r/a.png')).toThrow(/no content type/);
  });

  it('a document for the engine has the cleaned body and the source path as label', () => {
    const doc = documentFor({ ...sourceDoc('---\ntitle: T\n---\nbody  \r\n'), blobId: 'blob-1' });
    expect(doc).toEqual({
      key: 'gitlab/r/p.md', body: 'body\n', metadataJson: buildMetadata(sourceDoc('---\ntitle: T\n---\nbody  \r\n')),
      version: 'blob-1', label: 'p.md', parent: '', projectOrSpace: 'r', path: 'p.md',
    });
  });
});

// From gitlab_client.py: the title and the files the importer reads.
describe('TestTitleAndScope', () => {
  it('the title is the front matter title then the first heading then the file name', () => {
    expect(titleFor(new Map([['title', 'Front']]), '# Heading', 'docs/a.md')).toBe('Front');
    expect(titleFor(new Map(), 'intro\r\n# Heading  \nmore', 'docs/a.md')).toBe('Heading');
    expect(titleFor(new Map(), '## Not level 1', 'docs/a.md')).toBe('a.md');
  });

  it('only markdown files are in scope', () => {
    expect(inScope('docs/A.MD')).toBe(true);
    expect(inScope('docs/a.txt')).toBe(false);
  });
});

// Freshness metadata: deprecated (always present) and modified_at (best effort).
describe('FreshnessMetadata', () => {
  it('metadata file always carries deprecated false', () => {
    expect(buildMetadata(sourceDoc('no front matter'))).toContain('"deprecated":{"value":{"booleanValue":false,"type":"BOOLEAN"}}');
  });

  it('front matter deprecated true flows into metadata file', () => {
    expect(buildMetadata(sourceDoc('---\ndeprecated: true\n---\nbody'))).toContain('"deprecated":{"value":{"booleanValue":true,"type":"BOOLEAN"}}');
  });

  it('status deprecated also marks deprecated', () => {
    expect(buildMetadata(sourceDoc('---\nstatus: deprecated\n---\nbody'))).toContain('"booleanValue":true');
  });

  it('front matter date becomes numeric modified at', () => {
    expect(buildMetadata(sourceDoc('---\nupdated: 2024-06-01\n---\nbody'))).toContain('"modified_at":{"value":{"numberValue":1717200000,"type":"NUMBER"}}');
  });

  it('absent date omits modified at', () => {
    expect(buildMetadata(sourceDoc('no date here'))).not.toContain('modified_at');
  });
});
