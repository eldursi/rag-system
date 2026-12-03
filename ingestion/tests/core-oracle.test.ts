// The Python decision oracle: fixtures/oracle/core.json holds the decisions the Python ingestion makes
// for a fixed set of inputs (ingestion/oracle/gen_core_oracle.py). This test feeds the same inputs to
// ingestion/core and expects the same decisions. It needs no Python. Bytes are not compared (D2).
//
// Where TypeScript deliberately decides otherwise, the case is in TS_DIFFERS with its reason and the
// TypeScript value. A listed case that no longer differs fails, so the list stays true.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONFLUENCE_SOURCE, buildPageMetadata, pageKey, pageText, type ConfluencePage } from '../core/confluence-content.js';
import {
  StateCorruptError, decodeCheckpoint, emptyCheckpoint, finishState, planCheckpoint,
  type Cursor, type ExcludedDocument, type ImportCheckpoint, type UnreadableProjectOrSpace,
} from '../core/engine-state.js';
import { utcIso } from '../core/formats.js';
import {
  GITLAB_SOURCE, buildMetadata, cleanMarkdown, documentFor, identifierKey, inScope, normalize, parseFrontMatter,
  parseIdentifiers, s3KeyFor, titleFor, type SourceDoc,
} from '../core/gitlab-content.js';
import {
  checkBudget, fit, markDeprecated, parseEpoch, serializeMetadata, type Attributes,
} from '../core/metadata.js';

// The oracle is plain JSON written by Python. Its shape is pinned by the generator, not by TypeScript.
type Json = any;
const ORACLE: Record<string, Json[]> = JSON.parse(
  readFileSync(new URL('../fixtures/oracle/core.json', import.meta.url), 'utf8'),
);

const D2_ESCAPES = 'D2: Python writes a non-ASCII character as a 6-byte \\uXXXX escape; TypeScript writes its 2 to 3 UTF-8 '
  + 'bytes, so the same metadata file is smaller and the budget decision changes.';

/** Cases where TypeScript deliberately decides otherwise: `section/name` to the reason and the TypeScript value. */
const TS_DIFFERS: Record<string, { reason: string; ts: (python: Json) => Json }> = {
  'metadata/3-byte title just over the Python budget': { reason: D2_ESCAPES, ts: () => ({ budget: null }) },
  'fit/non-ASCII items': { reason: D2_ESCAPES, ts: () => ({ kept: 5 }) },
  // Python dropped the 1 identifier to fit; TypeScript keeps it.
  'gitlab/multi-byte title near budget': {
    reason: D2_ESCAPES,
    ts: (python) => ({
      budget: null,
      kept: ['jira-key#ABC-1'],
      metadata: { ...python.metadata, identifiers: { value: { type: 'STRING_LIST', stringListValue: ['jira-key#ABC-1'] } } },
    }),
  },
};

const attributesOf = (text: string): Json => (JSON.parse(text) as Json).metadataAttributes ?? {};
const keptOf = (text: string): string[] => attributesOf(text).identifiers?.value?.stringListValue ?? [];

/** Compare 1 case; a TS_DIFFERS case must differ in exactly the listed fields, with the listed values. */
function check(section: string, name: string, actual: Json, expected: Json): void {
  const differs = TS_DIFFERS[`${section}/${name}`];
  if (!differs) {
    expect(actual, `${section}/${name}`).toEqual(expected);
    return;
  }
  const ts = differs.ts(expected);
  const fields = Object.keys(ts);
  for (const field of fields) {
    expect(actual[field], `${section}/${name} ${field}: ${differs.reason}`).toEqual(ts[field]);
    expect(actual[field], `${section}/${name} ${field} no longer differs: remove it from TS_DIFFERS`).not.toEqual(expected[field]);
  }
  const rest = (o: Json) => Object.fromEntries(Object.entries(o).filter(([k]) => !fields.includes(k)));
  expect(rest(actual), `${section}/${name}`).toEqual(rest(expected));
}

const section = (name: string): Json[] => {
  const cases = ORACLE[name];
  if (!cases?.length) throw new Error(`the oracle has no ${name} cases`);
  return cases;
};

describe('core oracle: metadata', () => {
  it('typed attributes and budget decisions', () => {
    for (const c of section('metadata')) {
      const text = serializeMetadata(c.attributes as Attributes);
      check('metadata', c.name, { metadata: attributesOf(text), budget: checkBudget(text) }, c.expected);
    }
  });

  it('fit keeps the same identifiers', () => {
    for (const c of section('fit')) {
      const text = fit({ ...c.attributes, identifiers: c.list }, 'identifiers');
      const actual = { kept: keptOf(text), budget: checkBudget(text) };
      const differs = TS_DIFFERS[`fit/${c.name}`];
      // The kept count is the decision; the TS_DIFFERS entry gives the count.
      check('fit', c.name, differs ? { ...actual, kept: actual.kept.length } : actual,
        differs ? { ...c.expected, kept: c.expected.kept.length } : c.expected);
    }
  });

  it('budget reasons for raw files', () => {
    for (const c of section('budget')) check('budget', c.name, checkBudget(c.text), c.expected);
  });

  it('the deprecated mark', () => {
    for (const c of section('deprecate')) check('deprecate', c.name, attributesOf(markDeprecated(c.text)), c.expected);
  });

  it('epoch seconds from date strings', () => {
    for (const c of section('epoch')) check('epoch', JSON.stringify(c.raw), parseEpoch(c.raw), c.expected);
  });

  it('utc time strings', () => {
    for (const c of section('utcIso')) check('utcIso', String(c.millis), utcIso(new Date(c.millis)), c.expected);
  });
});

describe('core oracle: content', () => {
  it('gitlab front matter, identifiers, title, body and metadata', () => {
    for (const c of section('gitlab')) {
      const repo: string = c.repo ?? 'g/r';
      const { meta, body } = parseFrontMatter(c.content);
      const raw = meta.get('identifiers');
      const identifiers = raw === undefined ? [] : parseIdentifiers(raw);
      const title = titleFor(meta, body, c.path);
      const doc: SourceDoc = {
        path: c.path, repo, commitSha: 'c'.repeat(40), content: c.content,
        url: `https://gitlab.example.com/${repo}/-/blob/main/${c.path}`, title, identifiers,
      };
      const text = buildMetadata(doc);
      check('gitlab', c.name, {
        meta: Object.fromEntries(meta), body, identifiers: identifiers.map(identifierKey), title,
        normalize: normalize(c.content), cleanMarkdown: cleanMarkdown(c.content), key: s3KeyFor(repo, c.path),
        inScope: inScope(c.path), metadata: attributesOf(text), kept: keptOf(text), budget: checkBudget(text),
      }, c.expected);
    }
  });

  it('confluence page text, key and metadata', () => {
    for (const c of section('confluence')) {
      const p = c.page;
      const page: ConfluencePage = {
        space: p.space, pageId: p.page_id, title: p.title, version: p.version,
        url: `https://x.atlassian.net/wiki/spaces/${p.space}/pages/${p.page_id}`, bodyHtml: p.body_html,
        updatedAt: p.updated_at ?? '', deprecated: p.deprecated ?? false,
      };
      const text = buildPageMetadata(page);
      check('confluence', c.name, { pageText: pageText(page), key: pageKey(page), metadata: attributesOf(text), budget: checkBudget(text) }, c.expected);
    }
  });
});

const gdoc = (spec: Json): SourceDoc => ({
  path: spec.path, repo: spec.repo ?? 'r', commitSha: 'c1', content: spec.body ?? 'hello', url: `http://u/${spec.path}`,
  title: spec.title ?? 'A', identifiers: [], blobId: `b-${spec.body ?? 'hello'}`,
});

function stateOf(priorDocs: Json[]): ImportCheckpoint {
  const documents = priorDocs.map(gdoc).map(documentFor);
  const plan = planCheckpoint({
    prior: emptyCheckpoint(), documents, unread: [], pending: [], excluded: new Map(), superseded: [],
    changes: { refs: new Map(documents.map((d) => [d.key, d])), seenKeys: new Set(documents.map((d) => d.key)) },
  });
  return finishState(plan, emptyCheckpoint(), new Map(), new Map(), new Map(), new Map());
}

const cursorMap = (o: Json = {}): Map<string, Cursor> => new Map(Object.entries(o) as [string, Cursor][]);

describe('core oracle: engine', () => {
  it('checkpoint plans and next states', () => {
    for (const c of section('plan')) {
      const priorCursors = cursorMap(c.priorCursors);
      const prior: ImportCheckpoint = { ...stateOf(c.prior), cursors: new Map([...stateOf(c.prior).cursors, ...priorCursors]) };
      const documents = (c.docs as Json[]).map(gdoc).map(documentFor);
      const refs = new Map<string, unknown>(documents.map((d) => [d.key, d]));
      for (const k of c.refsOnly ?? []) refs.set(k, null);
      const excluded = new Map<string, ExcludedDocument>((c.excluded ?? []).map((q: ExcludedDocument) => [q.key, q]));
      const plan = planCheckpoint({
        prior, documents, excluded, unread: c.unread ?? [], pending: c.pending ?? [], superseded: c.superseded ?? [],
        changes: {
          refs, seenKeys: new Set([...documents.map((d) => d.key), ...(c.extraSeen ?? [])]),
          unreadableProjectsOrSpaces: new Map(Object.entries(c.unreadableScopes ?? {}) as [string, string][]),
        },
      });
      const withdrawn: Record<string, string | null> = c.withdrawnShas ?? {};
      const unreadable = new Map<string, UnreadableProjectOrSpace>(Object.entries(c.unreadable ?? {}).map(([name, sync]) =>
        [name, { projectOrSpace: name, reason: c.unreadableScopes[name], lastGoodSync: sync as string }]));
      const state = finishState(plan, prior, new Map(Object.entries(withdrawn)), unreadable, cursorMap(c.cursors), priorCursors);
      const sorted = (keys: Iterable<string>) => [...keys].sort();
      check('plan', c.name, {
        writeBody: sorted(plan.sync.docs.filter((d) => d.writeBody).map((d) => d.document.key)),
        writeMetadata: sorted(plan.sync.docs.filter((d) => d.writeMetadata).map((d) => d.document.key)),
        removed: sorted(plan.sync.removalMarkers.map((e) => e.key)),
        withdraw: plan.withdraw,
        excludedKept: sorted(plan.excluded.keys()),
        held: sorted(plan.held),
        seen: sorted(plan.seen),
        entries: [...state.entries.values()].sort((a, b) => (a.key < b.key ? -1 : 1))
          .map((e) => [e.key, e.version, e.label, withdrawn[e.key] ? e.metadataSha === withdrawn[e.key] : null]),
        unreadable: sorted(state.unreadable.keys()),
        cursors: Object.fromEntries([...state.cursors].sort(([a], [b]) => (a < b ? -1 : 1))),
      }, c.expected);
    }
  });

  it('sync state decoding accepts and refuses the same states', () => {
    for (const c of section('decode')) {
      const source = c.source === 'gitlab' ? GITLAB_SOURCE : CONFLUENCE_SOURCE;
      let actual: Json;
      try {
        const state = decodeCheckpoint(source, JSON.stringify(c.state));
        actual = {
          corrupt: false, entries: [...state.entries.keys()].sort(), excluded: [...state.excluded.keys()].sort(),
          unreadable: [...state.unreadable.keys()].sort(),
          cursors: Object.fromEntries([...state.cursors].sort(([a], [b]) => (a < b ? -1 : 1))),
        };
      } catch (e) {
        if (!(e instanceof StateCorruptError)) throw e;
        actual = { corrupt: true };
      }
      check('decode', c.name, actual, c.expected);
    }
  });
});
