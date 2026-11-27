/**
 * The answer view-model: every display decision for a `/query` result, made once. Each surface
 * only draws what this returns, so a new display field is added here, in `toAnswerView`, not in
 * each surface. Pure and framework-free.
 */
import { isHttpUrl } from './citation-view.js';
import { ragErrorMessage } from './errors.js';
import { GUARDRAIL_BLOCK_TEXT, errorTitle, errorTone } from './types.js';
import type { RagAnswer, RagCitation, RagError, RagErrorTone, RagIndexStatus } from './types.js';

/** One numbered source card: a number and a title that links out. `href` is set only for an http(s) URL. */
export interface CitationView {
  index: number;
  label: string;
  href: string | null;
}

/** One related link: a label and, for an http(s) URL, a link. Plain, never numbered. */
export interface RelatedLinkView {
  label: string;
  href: string | null;
}

/**
 * How old the index behind a response is, and what the reader must be warned about.
 * `age` is always shown. `warnings` is empty for a fresh, complete index.
 */
export interface IndexView {
  age: string;
  warnings: string[];
}

export interface RefusalView {
  kind: 'refusal';
  title: string;
  body: string;
  index?: IndexView;
  traceId: string;
}

export interface GroundedAnswerView {
  kind: 'answer';
  body: string;
  citations: CitationView[];
  related: RelatedLinkView[];
  index?: IndexView;
  traceId: string;
}

export type AnswerViewModel = RefusalView | GroundedAnswerView;

export interface ErrorView {
  tone: RagErrorTone;
  title: string;
  message: string;
  /** Set only when the backend sent `index` with the error (the freshness gate read it). */
  index?: IndexView;
}

export function toCitationView(citation: RagCitation, index: number): CitationView {
  return {
    index,
    label: citation.title?.trim() || citation.sourceUri || `Source ${index}`,
    href: isHttpUrl(citation.sourceUri) ? citation.sourceUri : null,
  };
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function ago(ms: number): string {
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (ms < MINUTE_MS) return 'just now';
  if (ms < HOUR_MS) return plural(Math.floor(ms / MINUTE_MS), 'minute');
  if (ms < DAY_MS) return plural(Math.floor(ms / HOUR_MS), 'hour');
  return plural(Math.floor(ms / DAY_MS), 'day');
}

/**
 * The index line and warnings, in words an employee reads. Undefined when the backend sent no
 * `index`: showing nothing is more honest than showing a guess.
 */
export function toIndexView(index: RagIndexStatus | undefined, now: number = Date.now()): IndexView | undefined {
  if (!index) return undefined;
  const updated = index.updatedAt === null ? Number.NaN : Date.parse(index.updatedAt);
  const age = Number.isNaN(updated)
    ? 'Index has not been updated yet'
    : `Index updated ${ago(Math.max(0, now - updated))}`;
  const warnings: string[] = [];
  if (index.stale) {
    warnings.push('The index may be out of date. This answer could miss recent changes.');
  }
  if (index.partial) warnings.push('Some sources could not be updated.');
  return { age, warnings };
}

/** Spread target: the key is absent, not undefined, when there is no index to show. */
function indexField(index: RagIndexStatus | undefined, now: number): { index?: IndexView } {
  const view = toIndexView(index, now);
  return view ? { index: view } : {};
}

export function toAnswerView(answer: RagAnswer, now: number = Date.now()): AnswerViewModel {
  // A Refusal is its own view, never the answer body with citations.
  if (answer.refused) {
    return {
      kind: 'refusal',
      // A guardrail block has no wire flag; its fixed text is the signal (contract `guardrailBlockText`).
      title: answer.answer === GUARDRAIL_BLOCK_TEXT ? 'Outside what I can answer' : "Couldn't find a grounded answer",
      body: answer.answer || 'This question could not be answered from the indexed corpus.',
      ...indexField(answer.index, now),
      traceId: answer.traceId,
    };
  }

  return {
    kind: 'answer',
    body: answer.answer,
    citations: answer.citations.map((citation, i) => toCitationView(citation, i + 1)),
    related: (answer.related ?? []).map((link) => ({
      label: link.title.trim() || link.url,
      href: isHttpUrl(link.url) ? link.url : null,
    })),
    ...indexField(answer.index, now),
    traceId: answer.traceId,
  };
}

/** Cap, pause, broken backend, client abort and a proxy refusal all come through here. */
export function toErrorView(error: RagError, now: number = Date.now()): ErrorView {
  return {
    tone: errorTone(error.kind),
    title: errorTitle(error.kind),
    message: ragErrorMessage(error),
    ...indexField(error.index, now),
  };
}
