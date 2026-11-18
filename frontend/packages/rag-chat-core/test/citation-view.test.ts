// The citation presentation helpers, which until now existed TWICE - once in `@rag/chat-ui` and
// once in the Backstage plugin. Pure, framework-free, and copied, which is how they drifted.
import { describe, it, expect } from 'vitest';
import { formatFreshness, isHttpUrl, previewSnippet, SNIPPET_MAX } from '../src/citation-view.js';

describe('isHttpUrl', () => {
  it('accepts http and https, and nothing else', () => {
    expect(isHttpUrl('https://docs.example.com/page')).toBe(true);
    expect(isHttpUrl('http://internal.example/page')).toBe(true);
    // A cited source can legitimately be an S3 URI rather than a link. Rendering it as an <a>
    // would give the reader a dead click.
    expect(isHttpUrl('s3://corpus/runbooks/incident.md')).toBe(false);
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpUrl('runbooks/incident.md')).toBe(false);
    expect(isHttpUrl(undefined)).toBe(false);
    expect(isHttpUrl('')).toBe(false);
  });
});

describe('previewSnippet', () => {
  it('strips leading YAML frontmatter so the preview starts at the prose', () => {
    const out = previewSnippet('---\ntitle: Checkout\nidentifiers: route:/checkout\n---\nThe checkout endpoint validates the cart.');
    expect(out).toBe('The checkout endpoint validates the cart.');
  });

  it('collapses whitespace, because a chunk carries the document\'s line breaks', () => {
    expect(previewSnippet('one\n\n  two\t three')).toBe('one two three');
  });

  it('clips at a word boundary rather than mid-word', () => {
    const input = 'lorem ipsum '.repeat(40).trim();
    const out = previewSnippet(input);
    expect(out).not.toBeNull();
    expect(out!.length).toBeLessThanOrEqual(SNIPPET_MAX + 1); // +1 for the ellipsis
    expect(out!.endsWith('…')).toBe(true);

    // The real property, and the one the first version of this test missed: the text before the
    // ellipsis must be a prefix of the input that STOPS AT A SPACE. Asserting only "ends with an
    // ellipsis, no dangling space" passed whether or not the boundary logic existed - mid-word
    // clipping satisfies both. Verified by mutation.
    const body = out!.slice(0, -1);
    expect(input.startsWith(body), 'the preview is a prefix of the source').toBe(true);
    expect(input[body.length], 'clipped mid-word').toBe(' ');
  });

  it('returns null for nothing worth showing', () => {
    expect(previewSnippet(undefined)).toBeNull();
    expect(previewSnippet('')).toBeNull();
    expect(previewSnippet('   ')).toBeNull();
    // Frontmatter and nothing else.
    expect(previewSnippet('---\ntitle: x\n---\n   ')).toBeNull();
  });
});

describe('formatFreshness', () => {
  // Locale-dependent output, so assert the DECISION (show or do not show) rather than the string.
  it('shows a date for a real timestamp, including the epoch', () => {
    expect(formatFreshness(1_700_000_000)).not.toBeNull();
    expect(formatFreshness(0), 'epoch is a real date, not a missing one').not.toBeNull();
  });

  it('shows nothing when there is nothing trustworthy', () => {
    expect(formatFreshness(undefined)).toBeNull();
    expect(formatFreshness(Number.NaN)).toBeNull();
    expect(formatFreshness(Number.POSITIVE_INFINITY)).toBeNull();
  });

  // THE CASE THE TWO COPIES DISAGREED ON. `!modifiedAt && modifiedAt !== 0` returned null;
  // `modifiedAt === undefined` did not, and `null * 1000` is 0, so the plugin rendered
  // 1 January 1970 as a source's last-modified date. The type says `number | undefined`, so this
  // is unreachable through the parser - but it was unreachable because of a guarantee stated in a
  // third file that neither copy mentioned, which is not the same as being safe.
  it('shows nothing for null, which one of the two old copies rendered as 1970', () => {
    expect(formatFreshness(null as unknown as undefined)).toBeNull();
  });
});
