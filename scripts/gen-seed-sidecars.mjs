// Generates KB metadata sidecars (`<file>.md.metadata.json`) for the sample corpus so the DEV SEED
// exercises the same freshness/citation metadata path the real GitLab exporter produces
// (ingestion/gitlab_export/content.py build_sidecar + common/metadata.py). Without these, the seed
// indexes with `numberOfMetadataDocumentsScanned: 0` and freshness-priority + rich citations stay
// inert (found at the first live deploy, 2026-07-28).
//
// This is the SEED equivalent of the exporter: the real exporter reads each doc's front-matter for
// title/date/deprecated; here we read front-matter title + assign a deterministic modified_at per
// file (the sample docs carry no date), matching the exporter's typed, sorted, compact JSON exactly.
//
// Run:  node scripts/gen-seed-sidecars.mjs   (writes *.md.metadata.json next to each sample .md)
import { readdirSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CORPUS = join(ROOT, 'sample-corpus');
// The seed deploys sample-corpus/<path> to s3://.../gitlab/<REPO>/<path>, so the sidecar `url`
// mirrors that layout (see infra SeedCorpus BucketDeployment + the gitlab/ inclusion prefix).
const REPO = 'meridian/handbook';
const SEED_COMMIT = 'seed0000000000000000000000000000000000000';

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

// Minimal front-matter parser (same tiny subset the exporter supports: `key: value` between --- fences).
function parseFrontMatter(md) {
  if (!md.startsWith('---')) return {};
  const end = md.indexOf('\n---', 3);
  if (end === -1) return {};
  const out = {};
  for (const line of md.slice(3, end).split('\n')) {
    const m = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (m) out[m[1].toLowerCase()] = m[2].trim();
  }
  return out;
}

// Same rules as ingestion/gitlab_export/content.py parse_identifiers + Identifier.key: a
// comma-separated list of `kind:value`; unknown kinds and empty values dropped; deduped in order;
// each element is `kind#value`. IDENTIFIER_KINDS mirrors ingestion/gitlab_export/models.py.
const IDENTIFIER_KINDS = new Set(['jira-key', 'feature-flag', 'route', 'service-repo']);
// ticket 39 / D-166: a STRING_LIST holds 1 to 10 items; the sidecar must stay within
// ingestion/common/engine.py SIDECAR_MAX_BYTES (1024 * 9 // 10 = 921).
const MAX_SIDECAR_IDENTIFIERS = 10;
const SIDECAR_MAX_BYTES = 921;

function parseIdentifierKeys(value) {
  const out = [];
  for (let token of value.split(',')) {
    token = token.trim();
    const i = token.indexOf(':');
    if (i === -1) continue;
    const kind = token.slice(0, i).trim();
    const ident = token.slice(i + 1).trim();
    if (!IDENTIFIER_KINDS.has(kind) || !ident) continue;
    const key = `${kind}#${ident}`;
    if (!out.includes(key)) out.push(key);
  }
  return out;
}

// Deterministic modified_at per file so recency ordering + in-context dates are demonstrable and
// stable (same file → same date, never destabilises a re-ingest). Spread across ~2024-2026.
function seededModifiedAt(relPath) {
  let h = 0;
  for (const ch of relPath) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const base = Date.UTC(2024, 0, 1) / 1000;
  return base + (h % 900) * 24 * 3600; // within ~2.5 years of 2024-01-01
}

// Typed metadataAttributes envelope, byte-identical to common/metadata.py serialize_sidecar
// (sorted keys, no spaces; None/undefined dropped; bool→BOOLEAN, number→NUMBER, array→STRING_LIST,
// else STRING).
//
// "Sorted keys" means EVERY level, as Python's json.dumps(sort_keys=True) does: the sidecar SHA
// gates re-embedding, so the bytes must match, not only the JSON.
function sortDeep(value) {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value === null || typeof value !== 'object') return value;
  const out = {};
  for (const k of Object.keys(value).sort()) out[k] = sortDeep(value[k]);
  return out;
}

export function serializeSidecar(attrs) {
  const typed = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null) continue;
    if (typeof v === 'boolean') typed[k] = { value: { type: 'BOOLEAN', booleanValue: v } };
    else if (typeof v === 'number') typed[k] = { value: { type: 'NUMBER', numberValue: v } };
    else if (Array.isArray(v)) typed[k] = { value: { type: 'STRING_LIST', stringListValue: v.map(String) } };
    else typed[k] = { value: { type: 'STRING', stringValue: String(v) } };
  }
  return JSON.stringify(sortDeep({ metadataAttributes: typed }));
}

/**
 * The sidecar attributes for one sample document. Pure: no filesystem writes.
 *
 * This is a SECOND implementation of a shape `ingestion/gitlab_export/content.py::build_sidecar`
 * also owns, and the two have drifted before: when D-44 dropped `repo` and `path` from the Python
 * builder, regenerating the seed corpus here silently reproduced the OLD shape, because nothing
 * compared them. `ingestion/tests/test_sidecar_size_budget.py` now asserts every seeded sidecar
 * equals what the real builder emits (except the seeded `modified_at`), so the next divergence fails instead of shipping.
 *
 * `repo` and `path` are absent by D-44: both are already inside `url`, nothing reads them, and the
 * 1 KB per-vector cap fails the whole ingestion job rather than one document.
 */
export function sidecarAttributes(relPath, md) {
  const fm = parseFrontMatter(md);
  return {
    source: 'gitlab',
    commit: SEED_COMMIT,
    url: `https://gitlab.example.com/${REPO}/-/blob/main/${relPath}`,
    title: fm.title ?? relPath.replace(/\.md$/, '').split('/').pop(),
    deprecated:
      (fm.deprecated ?? '').toLowerCase() === 'true' || (fm.status ?? '').toLowerCase() === 'deprecated',
    modified_at: seededModifiedAt(relPath),
    // `identifiers` is added by `fitIdentifiers` in main(): it needs the serialized size.
    identifiers: parseIdentifierKeys(fm.identifiers ?? '').slice(0, MAX_SIDECAR_IDENTIFIERS),
  };
}

/**
 * Serialize like build_sidecar: `identifiers` is absent when empty, and dropped from the end until
 * the sidecar is at most SIDECAR_MAX_BYTES (identifiers never quarantine a document).
 */
export function buildSidecar(relPath, md) {
  const { identifiers, ...rest } = sidecarAttributes(relPath, md);
  const ids = [...identifiers];
  for (;;) {
    const sidecar = serializeSidecar({ ...rest, identifiers: ids.length ? ids : null });
    if (!ids.length || Buffer.byteLength(sidecar, 'utf8') <= SIDECAR_MAX_BYTES) return sidecar;
    ids.pop();
  }
}

function main() {
  let count = 0;
  for (const file of walk(CORPUS)) {
    if (!file.endsWith('.md')) continue;
    const relPath = relative(CORPUS, file);
    writeFileSync(`${file}.metadata.json`, buildSidecar(relPath, readFileSync(file, 'utf8')));
    count += 1;
  }
  console.log(`wrote ${count} sidecars under sample-corpus/`);
}

// Entry guard: importing this module (a test wants `serializeSidecar`) must not rewrite every
// sidecar under sample-corpus/.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
