// `isHttpUrl`: only an http(s) URL becomes a link.
import { describe, it, expect } from 'vitest';
import { isHttpUrl } from '../../src/chat/citation-view.js';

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
