// Ticket 03 (ingestion redesign): the Confluence label read in phases, 1 request and 1 cursor each, and the
// check that the parent id changes no stored byte (RD-15).
import { describe, expect, it } from 'vitest';
import { RetryPolicy, WaitRequired } from '../core/retry.js';
import { buildPageMetadata, documentForPage, pageText } from '../core/confluence-content.js';
import { ConfluenceHttpSource } from '../sources/confluence-client.js';
import { SleepRecorder, errorResponse, fakeFetch, jsonResponse, noWaitRetry, type FakeFetch, type Route } from './support/fake-http.js';
import { confluencePage } from './support/docs.js';

const BASE = 'https://acme.atlassian.net';
const API = `${BASE}/wiki/api/v2`;

function api(route: Route): FakeFetch {
  return fakeFetch(route);
}

const sourceFor = (fake: FakeFetch, retry: RetryPolicy = noWaitRetry()): ConfluenceHttpSource =>
  new ConfluenceHttpSource({ baseUrl: BASE, email: 'e', apiToken: 't', spaces: ['ENG'], retry, fetch: fake.fetch });

const link = (path: string): Record<string, string> => ({ Link: `<${path}>; rel="next"` });
const longWait = (): RetryPolicy => new RetryPolicy({ sleep: new SleepRecorder().sleep, sleepBudget: () => 100 });

describe('findDeprecatedLabel', () => {
  it('makes exactly 1 request and returns the deprecated label id', async () => {
    const fake = api(() => jsonResponse({ results: [{ id: '8', name: 'howto' }, { id: '7', name: 'Deprecated' }] }));
    expect(await sourceFor(fake).findDeprecatedLabel('ENG', '99', null)).toEqual({ labelId: '7', next: null });
    expect(fake.urls).toEqual([`${API}/spaces/99/content/labels?limit=250`]);
  });

  it('2 labels named deprecated (prefixes my and global): the global one counts, in either order (ticket 11)', async () => {
    const my = { id: '5', name: 'deprecated', prefix: 'my' };
    const global = { id: '7', name: 'deprecated', prefix: 'global' };
    for (const results of [[my, global], [global, my]]) {
      const fake = api(() => jsonResponse({ results }));
      expect(await sourceFor(fake).findDeprecatedLabel('ENG', '99', null)).toEqual({ labelId: '7', next: null });
    }
    const only = api(() => jsonResponse({ results: [my] }));
    expect(await sourceFor(only).findDeprecatedLabel('ENG', '99', null)).toEqual({ labelId: '5', next: null });
  });

  it('surfaces the Link cursor when the label is not on the page, and resumes from it', async () => {
    const next = '/wiki/api/v2/spaces/99/content/labels?cursor=c2&limit=250';
    const fake = api((url) => (url.searchParams.has('cursor')
      ? jsonResponse({ results: [{ id: '7', name: 'deprecated' }] })
      : jsonResponse({ results: [{ id: '8', name: 'howto' }] }, link(next))));
    const source = sourceFor(fake);
    const first = await source.findDeprecatedLabel('ENG', '99', null);
    expect(first).toEqual({ labelId: null, next: `${BASE}${next}` });
    expect(await source.findDeprecatedLabel('ENG', '99', first.next)).toEqual({ labelId: '7', next: null });
    expect(fake.urls).toHaveLength(2);
  });

  it('returns no label and no cursor on the last page without the label', async () => {
    const fake = api(() => jsonResponse({ results: [] }));
    expect(await sourceFor(fake).findDeprecatedLabel('ENG', '99', null)).toEqual({ labelId: null, next: null });
  });

  it('throws WaitRequired with the seconds for a long Retry-After', async () => {
    const fake = api(() => errorResponse(429, 500));
    await expect(sourceFor(fake, longWait()).findDeprecatedLabel('ENG', '99', null)).rejects.toMatchObject({ name: 'WaitRequired', seconds: 500 });
    await expect(sourceFor(fake, longWait()).findDeprecatedLabel('ENG', '99', null)).rejects.toBeInstanceOf(WaitRequired);
  });

  it('a failed request is ListingUnavailable, never an empty answer', async () => {
    const fake = api(() => errorResponse(503));
    await expect(sourceFor(fake).findDeprecatedLabel('ENG', '99', null)).rejects.toMatchObject({ name: 'ListingUnavailable' });
  });
});

describe('labelPagesPage', () => {
  it('makes exactly 1 request and surfaces the Link cursor', async () => {
    const next = '/wiki/api/v2/labels/7/pages?cursor=p2&space-id=99&limit=250';
    const fake = api(() => jsonResponse({ results: [{ id: '41' }, { id: '42' }] }, link(next)));
    expect(await sourceFor(fake).labelPagesPage('7', '99', null)).toEqual({ pageIds: ['41', '42'], next: `${BASE}${next}` });
    expect(fake.urls).toEqual([`${API}/labels/7/pages?space-id=99&limit=250`]);
  });

  it('resumes from a cursor and ends with next null', async () => {
    const cursor = `${API}/labels/7/pages?cursor=p2&space-id=99&limit=250`;
    const fake = api(() => jsonResponse({ results: [{ id: '43' }] }));
    expect(await sourceFor(fake).labelPagesPage('7', '99', cursor)).toEqual({ pageIds: ['43'], next: null });
    expect(fake.urls).toEqual([cursor]);
  });

  it('throws WaitRequired with the seconds for a long Retry-After', async () => {
    const fake = api(() => errorResponse(429, 500));
    await expect(sourceFor(fake, longWait()).labelPagesPage('7', '99', null)).rejects.toMatchObject({ name: 'WaitRequired', seconds: 500 });
  });

  it('a result list that is missing is malformed, not empty', async () => {
    const fake = api(() => jsonResponse({ nope: [] }));
    await expect(sourceFor(fake).labelPagesPage('7', '99', null)).rejects.toMatchObject({ name: 'ListingUnavailable' });
  });
});

describe('deprecatedIds stays', () => {
  it('still returns the same set through the phases', async () => {
    const fake = api((url) => (url.pathname.endsWith('/content/labels')
      ? jsonResponse({ results: [{ id: '7', name: 'deprecated' }] })
      : jsonResponse({ results: [{ id: '41' }] })));
    expect([...(await sourceFor(fake).deprecatedIds('ENG', '99'))]).toEqual(['41']);
  });
});

describe('RD-15: the parent id changes no stored byte', () => {
  it('2 pages that differ only in parentId render the same body and metadata', () => {
    const a = confluencePage(7, { parent: 'p1', version: 3, updatedAt: '2026-11-01T00:00:00.000Z' });
    const b = confluencePage(7, { parent: 'p2', version: 3, updatedAt: '2026-11-01T00:00:00.000Z' });
    expect(pageText(a)).toBe(pageText(b));
    expect(buildPageMetadata(a)).toBe(buildPageMetadata(b));
    const [da, db] = [documentForPage(a), documentForPage(b)];
    expect({ ...da, parent: '' }).toEqual({ ...db, parent: '' });
  });
});

describe('page listing without body-format (research 1.3)', () => {
  it('the listing request has no body-format and the summary takes version.number', async () => {
    const fake = api(() => jsonResponse({ results: [{ id: '41', title: 'A', parentId: '1', version: { number: 5 }, _links: { webui: '/spaces/ENG/pages/41' } }] }));
    const [pages] = await sourceFor(fake).listSpacePage('ENG', '99', null);
    expect(fake.urls[0]).not.toContain('body-format');
    expect(pages[0]).toMatchObject({ pageId: '41', version: 5 });
  });
});
