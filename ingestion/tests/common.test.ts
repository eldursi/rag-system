// Twin of test_common.py. The shared helpers: the I1 SHA gate (`contentSha`), the metadata file byte
// form (`serializeMetadata`, `stableJson`) and the UTC time form (`utcIso`).
import jsonata from 'jsonata';
import { describe, expect, it } from 'vitest';
import { ISO_SECONDS } from '../../infra/constructs/sync-steps.js';
import {
  BODY_OVER_CAP, MAX_DOCUMENT_BYTES, NOT_UTF8, PermanentDocumentError, checkDocument, readableText, type Document,
} from '../core/engine-state.js';
import { contentSha, stableJson, utcIso } from '../core/formats.js';
import { METADATA_MALFORMED, parseEpoch, serializeMetadata, typedAttributes } from '../core/metadata.js';

const GOLDEN =
  '{"metadataAttributes":{"deprecated":{"value":{"booleanValue":false,"type":"BOOLEAN"}},'
  + '"modified_at":{"value":{"numberValue":123,"type":"NUMBER"}},'
  + '"title":{"value":{"stringValue":"Doc","type":"STRING"}}}}';

describe('TestContentSha', () => {
  it('differs for different input', () => {
    expect(contentSha('hello')).not.toBe(contentSha('hello!'));
  });

  it('matches known sha256 hex', () => {
    // sha256("hello"): a fixed vector anyone can check.
    expect(contentSha('hello')).toBe('2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
  });
});

// The metadata SHA gates re-embedding, so identical metadata must serialize to identical bytes:
// keys sorted at every level, no spaces, insertion order ignored.
describe('TestMetadataBytes', () => {
  it('matches the golden bytes in any insertion order', () => {
    expect(serializeMetadata({ title: 'Doc', deprecated: false, modified_at: 123 })).toBe(GOLDEN);
    expect(serializeMetadata({ modified_at: 123, title: 'Doc', deprecated: false })).toBe(GOLDEN);
  });

  it('typed attributes maps each value type and drops none', () => {
    const typed = typedAttributes({ s: 'x', flag: true, n: 123, list: ['a', 'b'], missing: null, absent: undefined });
    expect(typed).toEqual({
      s: { value: { type: 'STRING', stringValue: 'x' } },
      flag: { value: { type: 'BOOLEAN', booleanValue: true } },
      n: { value: { type: 'NUMBER', numberValue: 123 } },
      list: { value: { type: 'STRING_LIST', stringListValue: ['a', 'b'] } },
    });
  });

  it('parse epoch iso bare date and garbage', () => {
    expect(parseEpoch('2024-06-01T00:00:00Z')).toBe(1717200000);
    expect(parseEpoch('2024-06-01')).toBe(1717200000); // a bare date is midnight UTC
    expect(parseEpoch('not-a-date')).toBeNull();
  });

  it('parse epoch reads offsets and fractions and refuses impossible dates', () => {
    expect(parseEpoch('2024-06-01T02:00:00+02:00')).toBe(1717200000);
    expect(parseEpoch('2024-06-01T00:00:00')).toBe(1717200000); // no offset is UTC
    expect(parseEpoch(' 2024-06-01T00:00:00.999Z ')).toBe(1717200000);
    expect(parseEpoch('2024-02-30')).toBeNull();
    expect(parseEpoch('June 1 2024')).toBeNull();
  });
});

describe('TestStableJson', () => {
  it('sorts keys at every level and keeps array order', () => {
    expect(stableJson({ b: [3, { d: 1, c: 2 }], a: 'x' })).toBe('{"a":"x","b":[3,{"c":2,"d":1}]}');
  });

  it('sorts integer-like keys as strings', () => {
    expect(stableJson({ 10: 'a', 9: 'b', x: 'c' })).toBe('{"10":"a","9":"b","x":"c"}');
  });

  it('writes non-ASCII text as UTF-8, not as escapes', () => {
    expect(stableJson({ t: 'Ünïcode – T' })).toBe('{"t":"Ünïcode – T"}');
  });
});

// The lock conditions and the last complete sync compare these strings, so string order must be time order.
describe('TestUtcIso', () => {
  it('any zone becomes whole seconds utc with a z', () => {
    expect(utcIso(new Date('2026-09-23T14:00:00+02:00'))).toBe('2026-09-23T12:00:00Z');
  });

  it('a whole second sorts before a later fraction', () => {
    const whole = utcIso(new Date(Date.UTC(2026, 10, 19, 8, 0, 4, 0)));
    const later = utcIso(new Date(Date.UTC(2026, 10, 19, 8, 0, 4, 123)));
    const nextSecond = utcIso(new Date(Date.UTC(2026, 10, 19, 8, 0, 5, 0)));
    expect(whole <= later).toBe(true);
    expect(later < nextSecond).toBe(true);
    expect(later).toBe('2026-11-19T08:00:04Z');
  });

  it('equals the Step Functions ISO_SECONDS picture and truncates', () => {
    // R2: Step Functions writes drainUntil and snapshotCapturedAt with ISO_SECONDS; the code compares
    // those strings with its own.
    const millis = Date.UTC(2026, 11, 3, 10, 0, 0, 999);
    const stepFunctions = jsonata(`$fromMillis(${millis}, ${ISO_SECONDS})`).evaluate({}) as string;
    expect(stepFunctions).toBe('2026-12-03T10:00:00Z');
    expect(utcIso(new Date(millis))).toBe(stepFunctions);
  });
});

// R5: a document that is not UTF-8 or over 1 MB is held back, never written as replacement characters.
describe('TestReadableText', () => {
  const reasonOf = (fn: () => unknown): string => {
    try {
      fn();
    } catch (e) {
      expect(e).toBeInstanceOf(PermanentDocumentError);
      expect((e as Error).name).toBe('PermanentDocumentError');
      return (e as PermanentDocumentError).reason;
    }
    throw new Error('no PermanentDocumentError');
  };

  it('decodes UTF-8 text', () => {
    expect(readableText(new TextEncoder().encode('Grüße – ok'), 'r', 'a.md')).toBe('Grüße – ok');
  });

  it('holds back bytes that are not UTF-8', () => {
    expect(reasonOf(() => readableText(new Uint8Array([0x61, 0xff, 0x62]), 'r', 'a.md', 'blob-1'))).toBe(NOT_UTF8);
  });

  it('holds back a document over 1 MB', () => {
    expect(reasonOf(() => readableText(new Uint8Array(MAX_DOCUMENT_BYTES + 1), 'r', 'a.md'))).toBe(BODY_OVER_CAP);
    expect(readableText(new Uint8Array(MAX_DOCUMENT_BYTES).fill(0x61), 'r', 'a.md')).toHaveLength(MAX_DOCUMENT_BYTES);
  });

  it('checkDocument holds back a large body or a malformed metadata file', () => {
    const doc: Document = {
      key: 'gitlab/r/a.md', body: 'x', metadataJson: serializeMetadata({ title: 'T' }),
      version: 'v1', label: 'a.md', parent: '', projectOrSpace: 'r', path: 'a.md',
    };
    expect(() => checkDocument(doc)).not.toThrow();
    // 'é' is 2 bytes: the body is over 1 MB in bytes, not in characters.
    expect(reasonOf(() => checkDocument({ ...doc, body: 'é'.repeat(MAX_DOCUMENT_BYTES / 2 + 1) }))).toBe(BODY_OVER_CAP);
    expect(reasonOf(() => checkDocument({ ...doc, metadataJson: '{' }))).toBe(METADATA_MALFORMED);
  });
});
