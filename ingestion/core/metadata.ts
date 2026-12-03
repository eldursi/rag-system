// The metadata file, shared by every source so no source module imports another: its typed attributes,
// its text (`serializeMetadata`), its budget (`checkBudget`), the trimming of a list attribute until
// it fits (`fit`) and the `deprecated` mark the engine sets (`markDeprecated`).
import { stableJson } from './formats.js';

// A Bedrock KB on S3 Vectors caps custom metadata at 1 KB and 35 keys per vector (D-25). Over it, the
// whole ingestion job fails, and a metadata file over 1 KB is skipped with no alarm (D-163). The
// budget keeps a margin for what Bedrock adds per vector.
export const KB_METADATA_CAP_BYTES = 1024;
export const KB_METADATA_CAP_KEYS = 35;
export const METADATA_MAX_BYTES = Math.floor((KB_METADATA_CAP_BYTES * 9) / 10); // 921: 10% margin
export const METADATA_MAX_KEYS = KB_METADATA_CAP_KEYS - 5; // 30
// Hold-back reasons (stored in the sync state and logged in `RAG_INGEST_HELD_BACK`).
export const METADATA_OVER_CAP = 'metadata-over-cap';
export const METADATA_MALFORMED = 'metadata-malformed';

export interface MetadataLimits {
  readonly maxBytes: number;
  readonly maxKeys: number;
}
export const METADATA_LIMITS: MetadataLimits = { maxBytes: METADATA_MAX_BYTES, maxKeys: METADATA_MAX_KEYS };

/** An attribute value before typing. `null` and `undefined` mean "absent". */
export type AttributeValue = string | number | boolean | readonly string[] | null | undefined;
export type Attributes = Readonly<Record<string, AttributeValue>>;

/** Bedrock `MetadataAttributeValue`, wrapped in `{value: ...}` as the S3 connector requires. */
export type TypedAttribute =
  | { readonly value: { readonly type: 'STRING'; readonly stringValue: string } }
  | { readonly value: { readonly type: 'BOOLEAN'; readonly booleanValue: boolean } }
  | { readonly value: { readonly type: 'NUMBER'; readonly numberValue: number } }
  | { readonly value: { readonly type: 'STRING_LIST'; readonly stringListValue: readonly string[] } };

/**
 * The typed `metadataAttributes` the S3 connector requires: each attribute is
 * `{value: {type, <typed>Value}}`, not a flat key to string map. An absent value is left out (an
 * unknown `modified_at` is omitted).
 */
export function typedAttributes(attributes: Attributes): Record<string, TypedAttribute> {
  const typed: Record<string, TypedAttribute> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (value === null || value === undefined) continue;
    if (typeof value === 'boolean') typed[key] = { value: { type: 'BOOLEAN', booleanValue: value } };
    else if (typeof value === 'number') typed[key] = { value: { type: 'NUMBER', numberValue: value } };
    else if (typeof value === 'string') typed[key] = { value: { type: 'STRING', stringValue: value } };
    else typed[key] = { value: { type: 'STRING_LIST', stringListValue: [...value] } };
  }
  return typed;
}

// An ISO date, optionally with a time, a fraction and an offset. A time without an offset is UTC.
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * A date or date-time string as epoch seconds (UTC), or null when it does not parse. Accepts a bare
 * `YYYY-MM-DD` (midnight UTC). The same input always gives the same number, so it never changes the
 * metadata SHA by itself.
 */
export function parseEpoch(raw: string): number | null {
  const m = ISO_DATE.exec(raw.trim());
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0', s = '0', zone = 'Z'] = m;
  const millis = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  const check = new Date(millis);
  // Date.UTC rolls over (February 30 becomes March 1): refuse a date that does not exist.
  if (check.getUTCMonth() !== Number(mo) - 1 || check.getUTCDate() !== Number(d)
    || Number(h) > 23 || Number(mi) > 59 || Number(s) > 59) return null;
  let offsetMinutes = 0;
  if (zone !== 'Z') {
    const digits = zone.slice(1).replace(':', '');
    offsetMinutes = (zone.startsWith('-') ? -1 : 1) * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2)));
  }
  return Math.floor(millis / 1000) - offsetMinutes * 60;
}

/**
 * The metadata file text: typed `metadataAttributes`, keys sorted, compact (`stableJson`). Identical
 * metadata always gives identical text (I1: the metadata SHA must be stable).
 */
export function serializeMetadata(attributes: Attributes): string {
  return stableJson({ metadataAttributes: typedAttributes(attributes) });
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The hold-back reason for a metadata file, or null when it fits. Bytes are the UTF-8 bytes of the
 * exact text written; keys are counted in `metadataAttributes`. A file that is not a JSON object, or
 * whose `metadataAttributes` is not an object of typed values, is `METADATA_MALFORMED`.
 */
export function checkBudget(text: string, limits: MetadataLimits = METADATA_LIMITS): string | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return METADATA_MALFORMED;
  }
  if (!isObject(raw)) return METADATA_MALFORMED;
  const attributes = 'metadataAttributes' in raw ? raw.metadataAttributes : {};
  if (!isObject(attributes)
    || !Object.values(attributes).every((v) => isObject(v) && isObject(v.value) && 'type' in v.value)) {
    return METADATA_MALFORMED; // not the typed shape `serializeMetadata` writes
  }
  const keys = Object.keys(attributes).length;
  if (Buffer.byteLength(text, 'utf8') > limits.maxBytes || keys > limits.maxKeys) return METADATA_OVER_CAP;
  return null;
}

/**
 * Serialize `attributes`, dropping items from the end of the list `attributes[listKey]` until the
 * file fits both limits; an empty list is absent. A file still over the budget without the list is
 * returned as is: `checkBudget` then holds the document back.
 */
export function fit(attributes: Attributes, listKey: string, limits: MetadataLimits = METADATA_LIMITS): string {
  const list = attributes[listKey];
  const items = Array.isArray(list) ? [...(list as readonly string[])] : [];
  for (;;) {
    const text = serializeMetadata({ ...attributes, [listKey]: items.length > 0 ? items : null });
    if (items.length === 0 || checkBudget(text, limits) === null) return text;
    items.pop();
  }
}

/** The stored metadata file `text` with `deprecated: true`, in the `serializeMetadata` format. */
export function markDeprecated(text: string): string {
  const data = JSON.parse(text) as Record<string, unknown>;
  const attributes = isObject(data.metadataAttributes) ? data.metadataAttributes : {};
  return stableJson({ ...data, metadataAttributes: { ...attributes, ...typedAttributes({ deprecated: true }) } });
}
