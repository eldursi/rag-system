/**
 * Presentation helpers for a citation: is this a link, what does the preview read, what date does
 * the freshness line show.
 *
 * These are pure, framework-free, and were copied into BOTH render surfaces - `@rag/chat-ui` and
 * the Backstage plugin - which is how they drifted. `formatFreshness` ended up with two different
 * first guards:
 *
 *   chat-ui: if (!modifiedAt && modifiedAt !== 0) return null;
 *   plugin:  if (modifiedAt === undefined) return null;
 *
 * They agree on undefined, 0, NaN and real timestamps, and disagree on `null`, where one returns
 * null and the other renders 1 January 1970. That input is unreachable today - `toRagCitations`
 * only assigns a finite number - but the guarantee holding the two spellings together was stated
 * in a third file that neither copy mentioned. One implementation, two callers.
 *
 * (Worth recording: the drift was first reported as a disagreement on NaN. That was wrong - it
 * came from comparing only the first line of each function rather than running both. Both catch
 * NaN, just at different points.)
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
