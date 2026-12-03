// Confluence content: the stored HTML document, its object key and its metadata file. The body is
// Confluence's `export_view` HTML: macros are rendered on the server and links are absolute. It is
// stored as is and parsed by the Bedrock default parser; nothing is converted (D-126). Identical input
// gives identical text, because the content SHA gates rewrites (I1).
import type { Document, SourceShape } from './engine-state.js';
import { parseEpoch, serializeMetadata } from './metadata.js';

// Indexed prefix: the Confluence data source reads confluence/.
export const PAGE_PREFIX = 'confluence/';
// The sync state lives outside every indexed prefix, so the data source never reads it. The importer's
// IAM grant is scoped to this folder (infra/constructs/source-import-construct.ts).
export const STATE_PREFIX = 'ingestion-state/confluence/';

/** 1 page as the client reads it: the rendered body plus what the metadata file needs. */
export interface ConfluencePage {
  readonly space: string;
  readonly pageId: string;
  readonly title: string;
  readonly version: number;
  readonly url: string; // absolute web UI URL: the citation target
  readonly bodyHtml: string; // `export_view` format: HTML rendered on the server
  readonly updatedAt?: string; // the version's ISO time (the last edit)
  readonly deprecated?: boolean;
  readonly parentId?: string;
}

const HTML_ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' };
const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]!);

/**
 * A fixed HTML document around the rendered body, with the escaped title as `<title>` and as an `<h1>`,
 * unless the body already starts with that heading.
 */
export function pageText(page: ConfluencePage): string {
  const title = escapeHtml(page.title);
  const heading = `<h1>${title}</h1>`;
  const body = page.bodyHtml.trimStart().startsWith(heading) ? page.bodyHtml : `${heading}\n${page.bodyHtml}`;
  return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>${title}</title></head>\n<body>\n${body}\n</body></html>\n`;
}

export const pageKey = (page: Pick<ConfluencePage, 'space' | 'pageId'>): string => `${PAGE_PREFIX}${page.space}/${page.pageId}.html`;

/**
 * The typed metadata file, the same form as GitLab's. Keys shared with GitLab (source, url, title,
 * deprecated, modified_at) mean the same, so retrieval filters work across sources. `deprecated` is
 * always present (the retrieval filter key); `modified_at` (from the version time) is dropped when absent.
 */
export function buildPageMetadata(page: ConfluencePage): string {
  return serializeMetadata({
    source: 'confluence',
    space: page.space,
    page_id: page.pageId,
    version: String(page.version),
    url: page.url,
    title: page.title,
    deprecated: page.deprecated ?? false,
    modified_at: page.updatedAt ? parseEpoch(page.updatedAt) : null,
  });
}

/** 1 page rendered for the engine. */
export function documentForPage(page: ConfluencePage): Document {
  return {
    key: pageKey(page),
    body: pageText(page),
    metadataJson: buildPageMetadata(page),
    version: String(page.version),
    label: page.title,
    parent: page.parentId ?? '',
    projectOrSpace: page.space,
    path: page.pageId,
  };
}

/** Confluence's sync state shape. A cursor holds the space id and, optionally, the deprecated-label marker. */
export const CONFLUENCE_SOURCE: SourceShape = {
  name: 'confluence',
  checkpointPrefix: STATE_PREFIX,
  keyPrefix: PAGE_PREFIX,
  cursorFields: ['spaceId'],
  optionalCursorFields: ['deprecated'],
  documentPrefix: (space) => `${PAGE_PREFIX}${space}/`,
};
