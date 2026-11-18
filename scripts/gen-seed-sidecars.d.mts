// Types for the seed sidecar generator, which is plain .mjs (it runs with bare `node`, no build
// step). `tests/seed-sidecar-bytes.test.ts` imports it, and under moduleResolution NodeNext tsc
// will not infer types for a .mjs module without a declaration - it errors TS7016 rather than
// falling back to `any`. Declaring only what is imported is narrower than turning on `allowJs`
// for the whole project.
//
// `sidecarAttributes` is exported by the script but deliberately NOT declared here: nothing
// imports it, and a declaration with no consumer is a thing to keep in sync for no reason.

/**
 * Typed `metadataAttributes` envelope, byte-identical to `ingestion/common/metadata.py`
 * `serialize_sidecar`: keys sorted at every level, no spaces, null/undefined dropped.
 */
export function serializeSidecar(
  attrs: Record<string, string | number | boolean | null | undefined>,
): string;
