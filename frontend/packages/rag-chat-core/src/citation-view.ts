/**
 * Presentation helper for a citation: is this a link. One implementation for both surfaces (D-60).
 * The snippet preview and the freshness date were removed with the card content (D-119).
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
