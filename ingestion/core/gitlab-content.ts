// GitLab content: Markdown normalization, front matter, identifiers, object keys and the metadata file.
// Everything here is deterministic: identical input gives identical text, so the SHA write gate (I1)
// sees only real content changes.
import type { Document, SourceShape } from './engine-state.js';
import { fit, parseEpoch } from './metadata.js';

// Object-key prefix in the corpus bucket; the KB's S3 data source reads only this prefix.
export const S3_PREFIX = 'gitlab';
// The sync state lives outside every indexed prefix, so the data source never reads it. The importer's
// IAM grant is scoped to this folder (infra/constructs/source-import-construct.ts).
export const STATE_PREFIX = 'ingestion-state/gitlab/';
// A metadata `stringListValue` holds 1 to 10 items (Bedrock MetadataAttributeValue).
export const MAX_METADATA_IDENTIFIERS = 10;
// Identifier kinds: `identifierKinds` in contracts/document-metadata.contract.json. Ingestion emits only
// identifiers a document author declares in front matter; it never infers them from prose.
export const IDENTIFIER_KINDS: ReadonlySet<string> = new Set(['jira-key', 'feature-flag', 'route', 'service-repo']);

/** A declared identifier, kept in the metadata file for evaluation drafting. */
export interface Identifier {
  readonly kind: string;
  readonly value: string;
}

/** The form in the metadata file: `kind#value`. */
export const identifierKey = (i: Identifier): string => `${i.kind}#${i.value}`;

/** 1 employee-readable Markdown file read from GitLab, before any write. */
export interface SourceDoc {
  readonly path: string; // repo-relative POSIX path, for example "runbooks/deploy.md"
  readonly repo: string; // project path with namespace, for example "platform/runbooks"
  readonly commitSha: string; // the commit the content was read at (provenance, not the I1 gate)
  readonly content: string; // raw Markdown, front matter included
  readonly url: string; // GitLab blob URL: the citation source URI
  readonly title: string;
  readonly identifiers?: readonly Identifier[];
  readonly blobId?: string; // the file's blob id as read: the change token kept in the sync state
}

const unifyLineEnds = (text: string): string => text.replace(/\r\n?/g, '\n');

/**
 * Canonical text, so that CRLF, trailing spaces and trailing blank lines never look like a content
 * change and cause a re-embed (I1).
 */
export function normalize(text: string): string {
  const body = unifyLineEnds(text).split('\n').map((line) => line.trimEnd()).join('\n').replace(/\n+$/, '');
  return body ? `${body}\n` : '';
}

/**
 * A deliberately tiny front-matter subset, NOT general YAML: a first line `---`, then `key: value`
 * lines, then a closing `---` line. Authors use it to declare `title:` and `identifiers:`. A leading
 * BOM and CRLF line ends do not hide the fence. An unclosed fence is plain body.
 */
export function parseFrontMatter(markdown: string): { meta: ReadonlyMap<string, string>; body: string } {
  const text = unifyLineEnds(markdown.startsWith('﻿') ? markdown.slice(1) : markdown);
  const lines = text.split('\n');
  if (lines[0]!.trim() !== '---') return { meta: new Map(), body: text };
  const close = lines.findIndex((line, i) => i > 0 && line.trim() === '---');
  if (close === -1) return { meta: new Map(), body: text };
  const meta = new Map<string, string>();
  for (const line of lines.slice(1, close)) {
    const colon = line.indexOf(':');
    if (!line.trim() || colon === -1) continue;
    meta.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
  }
  return { meta, body: lines.slice(close + 1).join('\n') };
}

/**
 * A front-matter `identifiers` value: a comma-separated list of `kind:value` (for example
 * `service-repo:payments-api, route:/checkout`). Unknown kinds are dropped; duplicates are dropped,
 * first one kept, order kept.
 */
export function parseIdentifiers(value: string): readonly Identifier[] {
  const out: Identifier[] = [];
  const seen = new Set<string>();
  for (const raw of value.split(',')) {
    const token = raw.trim();
    const colon = token.indexOf(':');
    if (!token || colon === -1) continue;
    const identifier = { kind: token.slice(0, colon).trim(), value: token.slice(colon + 1).trim() };
    if (!IDENTIFIER_KINDS.has(identifier.kind) || !identifier.value || seen.has(identifierKey(identifier))) continue;
    seen.add(identifierKey(identifier));
    out.push(identifier);
  }
  return out;
}

/**
 * The text written to S3 and embedded by the KB: front matter removed (it is metadata, not content)
 * and normalized, so the body SHA is stable across cosmetic edits.
 */
export const cleanMarkdown = (markdown: string): string => normalize(parseFrontMatter(markdown).body);

/**
 * The object key `gitlab/<repo>/<path>`. The repo is in it, so the same path in 2 repos does not
 * collide and a removal marker is per repo document.
 */
export function s3KeyFor(repo: string, path: string): string {
  return `${S3_PREFIX}/${repo.replace(/^\/+|\/+$/g, '')}/${path.replace(/^\/+/, '')}`;
}

/** A `.md` file: the only files the importer reads (D-11). */
export const inScope = (path: string): boolean => path.toLowerCase().endsWith('.md');

/** The title: front matter `title`, else the first level-1 heading, else the file name. */
export function titleFor(meta: ReadonlyMap<string, string>, body: string, path: string): string {
  const title = meta.get('title');
  if (title) return title;
  for (const line of body.split(/\r\n|\r|\n/)) {
    if (line.startsWith('# ')) return line.slice(2).trim();
  }
  return path.split('/').pop()!;
}

// Front-matter values that mean "this document is deprecated" (case-insensitive).
const DEPRECATED_TRUE = new Set(['true', 'yes', '1', 'deprecated']);
// Front-matter keys that may carry a last-modified date, most specific first.
const DATE_KEYS = ['modified_at', 'last_modified', 'updated_at', 'updated', 'date'];

const lowerKeys = (meta: ReadonlyMap<string, string>): ReadonlyMap<string, string> =>
  new Map([...meta].map(([k, v]) => [k.toLowerCase(), v.trim()]));

/**
 * True when the document declares deprecation (`deprecated: true` or `status: deprecated`). Written on
 * EVERY document (default false), so the retrieval filter keeps live documents.
 */
function frontMatterDeprecated(meta: ReadonlyMap<string, string>): boolean {
  const lowered = lowerKeys(meta);
  if (DEPRECATED_TRUE.has((lowered.get('deprecated') ?? '').toLowerCase())) return true;
  return (lowered.get('status') ?? '').toLowerCase() === 'deprecated';
}

/** The last-modified epoch from a declared front-matter date, or null (never made up). */
function frontMatterModifiedEpoch(meta: ReadonlyMap<string, string>): number | null {
  const lowered = lowerKeys(meta);
  for (const key of DATE_KEYS) {
    const raw = lowered.get(key);
    const epoch = raw ? parseEpoch(raw) : null;
    if (epoch !== null) return epoch;
  }
  return null;
}

/**
 * The KB metadata file (`<file>.metadata.json`): `source`, `commit`, `url`, `title`, `deprecated`
 * (always present, the retrieval filter key), `modified_at` and `identifiers`.
 *
 * `identifiers` is a `STRING_LIST` of the declared front-matter identifiers (`kind#value`), read by
 * evaluation drafting. It is absent when the document declares none and holds the first
 * `MAX_METADATA_IDENTIFIERS`. The budget wins: identifiers are dropped from the end until the file fits
 * (`fit`), so identifiers never hold back a document.
 *
 * `repo` and `path` are absent on purpose: `url` already holds both, and the metadata cap is small (D-44).
 *
 * `modifiedAt` (epoch seconds) is the last commit date of the file (D-282). When given it replaces the
 * front-matter date; the scope adapter always gives it. Without it the front-matter date stays (the old engine).
 */
export function buildMetadata(doc: SourceDoc, modifiedAt?: number): string {
  const { meta } = parseFrontMatter(doc.content);
  return fit({
    source: 'gitlab',
    commit: doc.commitSha,
    url: doc.url,
    title: doc.title,
    deprecated: frontMatterDeprecated(meta),
    modified_at: modifiedAt ?? frontMatterModifiedEpoch(meta),
    identifiers: (doc.identifiers ?? []).slice(0, MAX_METADATA_IDENTIFIERS).map(identifierKey),
  }, 'identifiers');
}

/** 1 GitLab file rendered for the engine: the cleaned body and the typed metadata file. */
export function documentFor(doc: SourceDoc): Document {
  return {
    key: s3KeyFor(doc.repo, doc.path),
    body: cleanMarkdown(doc.content),
    metadataJson: buildMetadata(doc),
    version: doc.blobId ?? '',
    label: doc.path,
    parent: '',
    projectOrSpace: doc.repo,
    path: doc.path,
  };
}

/** GitLab's sync state shape. A cursor is the default branch and its HEAD SHA. */
export const GITLAB_SOURCE: SourceShape = {
  name: 'gitlab',
  checkpointPrefix: STATE_PREFIX,
  keyPrefix: `${S3_PREFIX}/`,
  cursorFields: ['defaultBranch', 'sha'],
  optionalCursorFields: [],
  documentPrefix: (project) => s3KeyFor(project, ''),
};
