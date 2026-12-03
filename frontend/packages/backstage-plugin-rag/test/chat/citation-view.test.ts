// `isHttpUrl`: only an http(s) URL becomes a link.
import { describe, it, expect } from 'vitest';
import { isHttpUrl } from '../../src/chat/citation-view.js';
import { toCitationView } from '../../src/chat/answer-view.js';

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

describe('toCitationView updated date', () => {
  it('formats modifiedAt (epoch seconds) as a date in the user locale', () => {
    const seconds = Date.UTC(2026, 10, 20, 12) / 1000;
    const view = toCitationView({ title: 'A', modifiedAt: seconds }, 1);
    expect(view.updated).toBe(
      `updated ${new Date(seconds * 1000).toLocaleDateString(undefined, { dateStyle: 'medium' })}`
    );
    expect(view.updated).toMatch(/2026/);
  });

  it('has no date when modifiedAt is absent', () => {
    expect(toCitationView({ title: 'A' }, 1).updated).toBeUndefined();
  });
});
