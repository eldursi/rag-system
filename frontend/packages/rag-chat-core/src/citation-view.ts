/**
 * Presentation helpers for a citation: is this a link, what does the preview read, what date does
 * the freshness line show. One implementation for both surfaces (D-60): the copies in each surface
 * drifted apart.
 */

/** True for an http(s) URL. Anything else - an s3:// URI, a bare path, junk - is not a link. */
export function isHttpUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * A citation is a POINTER to a source, not the whole document, so the card shows a short preview
 * rather than the full retrieved chunk. Strips a leading YAML frontmatter fence, collapses
 * whitespace, and clips at a word boundary.
 */
export const SNIPPET_MAX = 220;

export function previewSnippet(snippet: string | undefined): string | null {
  if (!snippet) return null;
  const cleaned = snippet.replace(/^\s*---[\s\S]*?---\s*/, '').replace(/\s+/g, ' ').trim();
  if (cleaned === '') return null;
  if (cleaned.length <= SNIPPET_MAX) return cleaned;
  const clipped = cleaned.slice(0, SNIPPET_MAX);
  const lastSpace = clipped.lastIndexOf(' ');
  return `${(lastSpace > SNIPPET_MAX * 0.6 ? clipped.slice(0, lastSpace) : clipped).trimEnd()}…`;
}

/**
 * The freshness date for a cited source, or null when there is nothing trustworthy to show.
 *
 * One guard instead of the two spellings this replaces, and stricter than either: a date is shown
 * only for a FINITE number. That covers undefined, null, NaN and Infinity in one readable rule,
 * rather than relying on `new Date(x).getTime()` being NaN to catch the leftovers - which is what
 * made the two old versions agree by accident on some inputs and not others.
 */
export function formatFreshness(modifiedAt: number | undefined): string | null {
  if (typeof modifiedAt !== 'number' || !Number.isFinite(modifiedAt)) return null;
  // `modifiedAt` is epoch SECONDS (from the `modified_at` sidecar); JS Date wants milliseconds.
  const date = new Date(modifiedAt * 1000);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
