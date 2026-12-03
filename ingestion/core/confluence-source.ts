// The Confluence source interface: it keeps the adapter testable without network calls. The HTTP client of
// ingestion/sources implements it; the tests pass fakes.
import type { ConfluencePage } from './confluence-content.js';

/** 1 current page as a space listing reports it, without its body (REST v2). */
export interface PageSummary {
  readonly space: string; // the configured space key whose listing reported the page
  readonly pageId: string;
  readonly version: number;
  readonly parentId: string; // "" for a page at the top of its space
  readonly title: string;
  readonly deprecated: boolean; // the page carries the `deprecated` label (from the space's label listing)
}

export interface ConfluenceSource {
  readonly spaces: readonly string[]; // the allowlisted space keys (ADR-0010)

  /** The id of the space with this key. Throws `ListingUnavailable` after retries. */
  spaceId(space: string): Promise<string>;

  /**
   * Every current page of the space, without bodies, each with its `deprecated` label. Never a partial set:
   * throws `ListingUnavailable` when any listing page, or the label listing, fails after retries.
   */
  listSpace(space: string, spaceId: string): Promise<readonly PageSummary[]>;

  /**
   * 1 page of the listing from the cursor `url` (null: the first page): its pages and the cursor URL of the
   * next page (null on the last one). May throw `WaitRequired`.
   */
  listSpacePage?(space: string, spaceId: string, url: string | null): Promise<readonly [readonly PageSummary[], string | null]>;

  /** The ids of the pages labelled `deprecated` in the space. Needed with `listSpacePage`. May throw `WaitRequired`. */
  deprecatedIds?(space: string, spaceId: string): Promise<ReadonlySet<string>>;

  /**
   * 1 page with its `export_view` body. Null when it could not be read after retries (unread: its stored
   * object is kept and the import is incomplete).
   */
  readPage(page: PageSummary): Promise<ConfluencePage | null>;
}

export type PagedConfluenceSource = ConfluenceSource
  & Required<Pick<ConfluenceSource, 'listSpacePage' | 'deprecatedIds'>>;
