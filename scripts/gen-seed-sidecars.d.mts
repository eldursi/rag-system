// Types for the seed sidecar generator, which is plain .mjs (it runs with bare `node`, no build
// step). `tests/seed-sidecar-bytes.test.ts` imports it, and under moduleResolution NodeNext tsc
// will not infer types for a .mjs module without a declaration - it errors TS7016 rather than
// falling back to `any`. Declaring the two exports here is narrower than turning on `allowJs`
// for the whole project, and it means the test is type-checked rather than silently untyped.

/** Attribute values a sidecar can carry. `undefined`/`null` are dropped during serialization. */
export type SidecarAttributes = Record<string, string | number | boolean | null | undefined>;

/**
 * Typed `metadataAttributes` envelope, byte-identical to `ingestion/common/metadata.py`
 * `serialize_sidecar`: keys sorted at every level, no spaces, null/undefined dropped.
 */
export function serializeSidecar(attrs: SidecarAttributes): string;

/** The sidecar attributes for one sample document. Pure - performs no filesystem writes. */
export function sidecarAttributes(
  relPath: string,
  md: string,
): {
  source: string;
  repo: string;
  path: string;
  commit: string;
  url: string;
  title: string;
  deprecated: boolean;
  modified_at: number;
};
