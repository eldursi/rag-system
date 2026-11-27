/**
 * Types mirroring the RAG backend's `/query` response v2 and `/feedback` contract.
 * This module is the single source of truth for the API shape on the frontend side —
 * every consumer (chat-ui, the Backstage plugin, the standalone app) imports from here
 * instead of redefining these shapes locally.
 */

/** A single citation attached to an answer. */
export interface RagCitation {
  title?: string;
  sourceUri?: string;
  snippet?: string;
  /** Epoch SECONDS (matches the backend `modified_at` metadata); freshness signal for the cited source. */
  modifiedAt?: number;
}

/**
 * A document the backend's exact lookup found that the answer does not cite (D-53). A link to
 * show, never a citation. Pinned by `contracts/query-response.contract.json` `relatedLinkFields`.
 */
export const RAG_RELATED_LINK_FIELDS = ['title', 'url'] as const;
export type RagRelatedLink = { [K in (typeof RAG_RELATED_LINK_FIELDS)[number]]: string };

/**
 * How old and how complete the index behind an answer is (D-75). Pinned by
 * `contracts/query-response.contract.json` `indexFields`.
 * - `updatedAt`: the oldest source sync (ISO 8601), or null when a source has never synced.
 * - `stale`: true when `updatedAt` is null or older than the backend's threshold (default 48 hours).
 * - `partial`: true when a source recorded content it could not update.
 */
export const RAG_INDEX_FIELDS = ['updatedAt', 'stale', 'partial'] as const;
export interface RagIndexStatus {
  updatedAt: string | null;
  stale: boolean;
  partial: boolean;
}

/** A successful `/query` response (response v2). */
export interface RagAnswer {
  answer: string;
  citations: RagCitation[];
  /** Optional: a backend from before D-53 does not send it, and the client does not parse it yet. */
  related?: RagRelatedLink[];
  /** Optional: a backend from before D-75 does not send it. `toAnswerView` turns it into the index line and warnings. */
  index?: RagIndexStatus;
  refused: boolean;
  degraded: boolean;
  contextUsagePercent: number;
  lane: RagLane;
  latencyMs: number;
  traceId: string;
  /**
   * The conversation session this answer ended in (ticket 70, D-120). Send it back as
   * `RagQueryOptions.sessionId` to ask a follow-up. Absent when the backend keeps no session.
   */
  sessionId?: string;
}

/**
 * The retrieval paths `/query` can take, mirroring the backend's `Tier`.
 *
 * This was `lane: string`. The backend's union is closed - four values - and widening it here
 * threw that away at the HTTP seam, then rendered whatever arrived straight into a user-facing
 * badge. A tier renamed on the backend would have silently changed what an employee reads, with
 * nothing red anywhere.
 *
 * `'unknown'` is a real member rather than a cast: the wire can carry anything, and a client that
 * throws on an unrecognised tier would be worse than one that says so. It means "the backend told
 * us something this build does not know about", which is a different fact from any real tier.
 *
 * Pinned against the backend by `contracts/query-response.contract.json` - see
 * `test/contract.test.ts` here and `tests/fitness/query-response-contract.fitness.test.ts` there.
 */
export const RAG_LANES = ['simple', 'exact', 'answer', 'live'] as const;
export type RagLane = (typeof RAG_LANES)[number] | 'unknown';

/**
 * What to show a colleague for a given lane.
 *
 * The raw value was rendered into the badge as-is, so the UI showed the lane id - operator
 * vocabulary that means nothing to the person reading it, and a word CONTEXT.md explicitly lists
 * as one to avoid. `null` hides the badge entirely, which is the honest thing to do for a tier
 * this build has no name for.
 */
export function laneLabel(lane: RagLane): string | null {
  switch (lane) {
    // Only 'answer' is reachable (D-53, contracts/query-response.contract.json `reachableLanes`);
    // the other arms keep the switch exhaustive over the closed union.
    case 'simple':
      return 'Doc search';
    case 'exact':
      return 'Exact match';
    case 'answer':
      return 'Answer';
    // 'live' is declared only: D-47 deleted the Jira tier, so the label names no source.
    case 'live':
      return 'Live data';
    case 'unknown':
      return null;
  }
}

/**
 * The error kinds `/query` can report, mirroring the backend's `AppError['kind']`.
 *
 * This was `kind: string`, and the cost was concrete: nothing in the UI read it or the status
 * code, so a cap exhausted (429), answering paused (503) and the backend being down (502) all
 * rendered identically - the two most likely production failures, given identical treatment, when
 * they need three different sentences from the user's point of view.
 *
 * Pinned against the backend by `contracts/query-response.contract.json`.
 */
export const RAG_BACKEND_ERROR_KINDS = [
  'retrieval/backend-unavailable',
  'retrieval/timeout',
  'retrieval/invalid-query',
  'retrieval/permanent',
  'lookup/backend-unavailable',
  'cost/over-cap',
  'cost/kill-switch',
  'cost/backend-unavailable',
  'freshness/paused',
  'freshness/backend-unavailable',
  'grounding/backend-unavailable',
  'audit/backend-unavailable',
  'serving/unexpected',
  'request/disallowed-origin',
  'request/unsupported-media-type',
  'request/malformed',
  'request/forbidden',
  'request/rate-limited',
] as const;

/**
 * Every kind the client may hold: the backend's, the three the client produces itself when there
 * is no response to read, and `'unknown_error'` for a kind this build does not recognise.
 */
export type RagErrorKind =
  | (typeof RAG_BACKEND_ERROR_KINDS)[number]
  | 'network_error'
  | 'timeout'
  | 'cancelled'
  | 'not_allowed'
  | 'unknown_error';

/**
 * What KIND of problem this is, from the reader's point of view rather than the system's.
 *
 * The UI needs to say three different things - "you have run out of allowance", "this is paused
 * and will come back", "this is broken and someone has been told" - and it could not, because it
 * had a bare string. Exhaustive on purpose: a new kind is a compile error here, which forces the
 * decision about what a colleague should read rather than defaulting it to the generic arm.
 */
export type RagErrorTone = 'budget' | 'paused' | 'broken' | 'stopped' | 'rejected' | 'blocked';

export function errorTone(kind: RagErrorKind): RagErrorTone {
  switch (kind) {
    // A budget, not a fault. The user needs to know it resets, not that something failed.
    case 'cost/over-cap':
      return 'budget';
    // Temporary and deliberate. The kill switch is an operator stop: it does not reset by itself,
    // so it is a pause, not a daily allowance.
    case 'cost/kill-switch':
    // Temporary and deliberate: the evidence safety gate. Coming back is the useful fact.
    case 'freshness/paused':
    case 'freshness/backend-unavailable':
    // Busy (D-143): a rate limit or a full service, from the Backstage backend, the API Gateway
    // stage throttle, or a 429/502/503/504 without a contract body. It passes in seconds.
    case 'request/rate-limited':
      return 'paused';
    // The request itself could not be answered as asked - rephrasing or a different question is
    // the next move, which is not the same advice as "try again later".
    case 'retrieval/invalid-query':
    // Rejected at the EDGE, before the Router: a malformed body or an unsupported content type is
    // this client's own bug, and a disallowed origin is a deployment that has not been told about
    // this page. None of them is "try again later".
    case 'request/malformed':
    case 'request/unsupported-media-type':
    case 'request/disallowed-origin':
      return 'rejected';
    // The caller stopped it, or the client's own deadline did. Not a failure to report.
    case 'timeout':
    case 'cancelled':
      return 'stopped';
    // Nothing is broken and nothing is paused: a proxy in front of the API refused the request
    // (D-89). Its own category because the next move - sign in again or ask the proxy's admins - is
    // not "try again later" and not "rephrase".
    case 'not_allowed':
    // The API's own 403 in secret-header mode (ADR-0020): the caller did not come through the
    // proxy that holds the secret, or the proxy holds a stale one. Same next move as above.
    case 'request/forbidden':
      return 'blocked';
    // Everything else is ours to fix, and the user can only be told that it is being seen.
    case 'retrieval/backend-unavailable':
    case 'retrieval/timeout':
    case 'retrieval/permanent':
    case 'lookup/backend-unavailable':
    case 'cost/backend-unavailable':
    case 'grounding/backend-unavailable':
    case 'audit/backend-unavailable':
    case 'serving/unexpected':
    case 'network_error':
    case 'unknown_error':
      return 'broken';
  }
}

/**
 * The heading a colleague reads above the message.
 *
 * Both surfaces used a two-way "Request stopped" / "Request failed", which put a cap exhausted, a
 * deliberate pause and a broken backend under the same three words. The message underneath is
 * already caller-safe copy from the backend ([[D-36]]); this is the part that tells the reader
 * WHICH of those it is before they read it.
 */
export function errorTitle(kind: RagErrorKind): string {
  // Same tone as a pause, but the reader must not think answering was switched off (D-143).
  if (kind === 'request/rate-limited') return 'Ask the docs is busy';
  // The kill switch stays on until an operator resets it (it is not the daily cap).
  if (kind === 'cost/kill-switch') return 'Service paused';
  switch (errorTone(kind)) {
    case 'budget':
      return 'Daily limit reached';
    case 'paused':
      return 'Answering is paused';
    case 'rejected':
      return "Couldn't answer that";
    case 'stopped':
      return 'Request stopped';
    case 'blocked':
      return 'Access refused';
    case 'broken':
      return 'Something went wrong';
  }
}

/** An error shape returned by `/query` (non-2xx, or missing `answer`). */
export interface RagError {
  error: string;
  kind: RagErrorKind;
  lane?: RagLane;
  latencyMs?: number;
  traceId?: string;
  /** Present when the backend's freshness gate read the index (D-75), e.g. on `freshness/paused`. */
  index?: RagIndexStatus;
}

/** Discriminated result of a `RagClient.query()` call. Never thrown — always returned. */
export type RagResult =
  | { ok: true; answer: RagAnswer }
  | { ok: false; status: number; error: RagError };

export type FeedbackVerdict = 'up' | 'down';

/**
 * The wire keys of the optional thumbs-down category (ticket 74, D-154). Pinned against the backend
 * by `contracts/query-response.contract.json` `feedbackCategories` - see `test/contract.test.ts`.
 */
export const FEEDBACK_CATEGORIES = ['not-factually-correct', 'outdated', 'missing-source', 'other'] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

/**
 * The exact answer text of a refusal that a guardrail block produced (D-155). The response has no
 * "blocked" field, so `toAnswerView` picks its title by an exact match. Pinned against the backend by
 * `contracts/query-response.contract.json` `guardrailBlockText` - see `test/contract.test.ts`.
 */
export const GUARDRAIL_BLOCK_TEXT = "I can't help with this request.";

/** What the category picker shows for a wire key. */
export function feedbackCategoryLabel(category: FeedbackCategory): string {
  switch (category) {
    case 'not-factually-correct':
      return 'Not factually correct';
    case 'outdated':
      return 'Outdated';
    case 'missing-source':
      return 'Missing source';
    case 'other':
      return 'Other';
  }
}

export interface RagFeedbackInput {
  traceId: string;
  verdict: FeedbackVerdict;
  /** Optional, only with verdict 'down'; the API answers 400 for a category on 'up'. */
  category?: FeedbackCategory;
  comment?: string;
}

export interface RagFeedbackResult {
  ok: boolean;
}
