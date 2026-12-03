// Confluence as an engine adapter: list what changed since the sync state, fetch 1 page.
//
// `listDocuments` lists 1 allowlisted space's current pages without bodies (REST v2). A page is fetched only
// when it has no stored entry under its key (new, or moved from another space: the key holds the space) or
// its version, parent or title differs from the stored one, or its `deprecated` label was added or removed
// since the last listing (a label change keeps the version). A stored key that no configured space listed
// (deleted, trashed, archived, restricted or moved to an unconfigured space) is marked removed by the engine.
// The space id is resolved once and kept as the space's cursor, with the ids of its pages labelled
// `deprecated` (absent when there are none).
//
// The stored state is the engine's (`encodeCheckpoint`): each page entry keeps its version, title (`label`)
// and parent page id (`parent`).
import type { Document, ImportCheckpoint } from './engine-state.js';
import type { Listed, Listing, SourceAdapter } from './engine-run.js';
import { CONFLUENCE_SOURCE, documentForPage, pageKey } from './confluence-content.js';
import type { ConfluenceSource, PageSummary, PagedConfluenceSource } from './confluence-source.js';
import { WaitRequired } from './retry.js';

/** The saved listing of 1 space: the space id, the next cursor URL and the pages so far. */
interface SpaceListing extends Listing {
  version: 1;
  space: string;
  spaceId: string;
  next: string | null;
  pages: [string, number, string, string][]; // page id, version, parent id, title
  listed?: boolean; // every page is listed; the deprecated labels are read next
  deprecated?: string[];
  finished: boolean;
}

const isPaged = (source: ConfluenceSource): source is PagedConfluenceSource =>
  typeof source.listSpacePage === 'function' && typeof source.deprecatedIds === 'function';

export class ConfluenceAdapter implements SourceAdapter<PageSummary> {
  readonly name = CONFLUENCE_SOURCE.name;
  readonly checkpointPrefix = CONFLUENCE_SOURCE.checkpointPrefix;
  readonly keyPrefix = CONFLUENCE_SOURCE.keyPrefix;
  readonly cursorFields = CONFLUENCE_SOURCE.cursorFields;
  readonly optionalCursorFields = CONFLUENCE_SOURCE.optionalCursorFields;

  constructor(private readonly source: ConfluenceSource) {}

  get projectsOrSpaces(): readonly string[] {
    return this.source.spaces;
  }

  documentPrefix(space: string): string {
    return CONFLUENCE_SOURCE.documentPrefix(space);
  }

  /**
   * `listing` holds the space id, the next cursor URL and the pages so far; it pauses when `shouldStop()` says
   * so after a page, or on `WaitRequired` (changes null). The `deprecated` labels are read once the pages are
   * complete; a finished listing gives the changes with no request.
   */
  async listDocuments(
    state: ImportCheckpoint, space: string, saved: Listing | null, shouldStop: () => boolean,
  ): Promise<Listed<PageSummary>> {
    const prefix = this.documentPrefix(space);
    const prior = state.cursors.get(prefix);
    let listing = saved as SpaceListing | null;
    if (listing === null || listing.space !== space) {
      const spaceId = prior ? prior.spaceId! : await this.source.spaceId(space);
      listing = { version: 1, space, spaceId, next: null, pages: [], finished: false };
    }
    const spaceId = listing.spaceId;
    if (!isPaged(this.source)) { // a source with no pages (test fakes): the whole space at once
      const whole = await this.source.listSpace(space, spaceId);
      listing.pages = whole.map((p) => [p.pageId, p.version, p.parentId, p.title]);
      listing.deprecated = whole.filter((p) => p.deprecated).map((p) => p.pageId).sort();
      listing.finished = true;
    }
    const paged = this.source as PagedConfluenceSource;
    while (!listing.finished) {
      try {
        if (!listing.listed) {
          const [batch, next] = await paged.listSpacePage(space, spaceId, listing.next);
          listing.next = next;
          listing.pages.push(...batch.map((p): [string, number, string, string] => [p.pageId, p.version, p.parentId, p.title]));
          if (listing.next === null) listing.listed = true;
          else if (shouldStop()) return { changes: null, listing, waitSeconds: 0 };
          continue;
        }
        listing.deprecated = [...(await paged.deprecatedIds(space, spaceId))].sort();
        listing.finished = true;
      } catch (e) {
        if (e instanceof WaitRequired) return { changes: null, listing, waitSeconds: e.seconds };
        throw e;
      }
    }
    const flagged = new Set(listing.deprecated ?? []);
    const pages = listing.pages.map(([pageId, version, parentId, title]): PageSummary => (
      { space, pageId, version, parentId, title, deprecated: flagged.has(pageId) }
    ));
    // A label added or removed without an edit keeps the version, so compare the labelled ids with the last
    // listing's and fetch every page that flipped.
    const labelled = [...new Set(pages.filter((p) => p.deprecated).map((p) => p.pageId))].sort();
    const cursor = { spaceId, ...(labelled.length > 0 ? { deprecated: labelled.join(',') } : {}) };
    const before = new Set((prior?.deprecated ?? '').split(',').filter(Boolean));
    const flipped = new Set([...labelled.filter((id) => !before.has(id)), ...[...before].filter((id) => !labelled.includes(id))]);
    const refs = new Map<string, PageSummary>();
    const versions = new Map<string, string>();
    for (const page of pages) {
      const key = pageKey(page);
      versions.set(key, String(page.version)); // the held-back token
      const entry = state.entries.get(key);
      if (entry === undefined || entry.version !== String(page.version) || entry.parent !== page.parentId || entry.label !== page.title
        || flipped.has(page.pageId)) {
        refs.set(key, page);
      }
    }
    return {
      changes: { refs, seenKeys: new Set(versions.keys()), versions, cursors: new Map([[prefix, cursor]]) },
      listing,
      waitSeconds: 0,
    };
  }

  async fetch(ref: PageSummary): Promise<Document | null> {
    const page = await this.source.readPage(ref);
    return page === null ? null : documentForPage(page);
  }
}
