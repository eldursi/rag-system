// Every cross-boundary failure is a tagged union member (CLAUDE.md invariant #4), so
// callers switch on `kind` exhaustively instead of catching exceptions. One union per
// port keeps the failure vocabulary local to the seam it belongs to.

export type RetrievalError =
  // Transient - safe to fail soft on the exact tier (supplementary retrieve may recover later).
  | { kind: 'retrieval/backend-unavailable'; message: string }
  | { kind: 'retrieval/timeout'; message: string }
  // Permanent/contract failures - must SURFACE, never be masked by exact-tier degradation
  // (Codex review 2026-06-22): a malformed query (our bug) or a denied/missing resource
  // (IAM / wrong KB id) would otherwise hide indefinitely behind a degraded answer.
  | { kind: 'retrieval/invalid-query'; message: string }
  | { kind: 'retrieval/permanent'; message: string };

export type LookupError =
  | { kind: 'lookup/not-found'; identifier: string }
  | { kind: 'lookup/backend-unavailable'; message: string };

export type LiveError =
  // fail-soft: a Jira outage must degrade to doc-only answers, never break them (ticket #13)
  | { kind: 'live/timeout'; message: string }
  | { kind: 'live/unavailable'; message: string };

export type CostGuardError =
  | { kind: 'cost/over-cap'; reason: string } // org-wide daily query-count cap hit (ADR-0007)
  | { kind: 'cost/kill-switch'; reason: string } // /rag/kill-switch engaged
  | { kind: 'cost/backend-unavailable'; message: string };

// Evidence currency is an admission condition, not a content-based refusal. A failed freshness
// read fails CLOSED, because it cannot prove both enabled sources are current and indexed.
export type FreshnessError =
  | { kind: 'freshness/paused'; reason: string }
  | { kind: 'freshness/stale-or-unknown'; reason: string }
  | { kind: 'freshness/backend-unavailable'; message: string };

export type GroundingError =
  // Guardrail BLOCK surfaces here so the AnswerPolicy can turn it into a graceful refusal (ADR-0008)
  | { kind: 'grounding/backend-unavailable'; message: string };

// Answerability check (roadmap R1, ADR-0008 amendment): distinct from grounding. Grounding asks "is
// the answer FAITHFUL to the evidence"; answerability asks "does the answer actually ANSWER the
// question, or is it a grounded non-answer ('I couldn't find it')". Backend failure fails OPEN (the
// grounding gate already ran), so this error is informational, not refusal-forcing.
export type AnswerabilityError = { kind: 'answerability/backend-unavailable'; message: string };

// Feedback capture (the /feedback endpoint): a user's up/down verdict on an answer, stored for the
// eval-harvesting loop (ADR-0002). Separate from AppError - /feedback is its own endpoint/flow, not
// part of the /query error union.
export type FeedbackError = { kind: 'feedback/backend-unavailable'; message: string };

export type IngestionError =
  | { kind: 'ingestion/source-unavailable'; message: string }
  | { kind: 'ingestion/write-failed'; message: string };

export type AuditLogError = { kind: 'audit/backend-unavailable'; message: string };

// The serving layer's own failure. NOT a port failure: this is what an unexpected exception
// anywhere below `handleQuery` becomes - a TypeError in an adapter, an SDK response shaped
// differently than its types claim, a bug of ours.
//
// It is a distinct kind rather than a reused `retrieval/backend-unavailable` because the audit
// record is read during an incident, and "the retrieval backend is unavailable" and "we have a
// bug" call for completely different responses. Mislabelling the second as the first sends
// whoever is on call to look at AWS.
export type ServingError = { kind: 'serving/unexpected'; message: string };

// Best-effort human string from an unknown thrown value, without assuming Error. `unknown` in,
// `unknown` out - no AWS types, so this is fine in core (invariant #2). Shared by every adapter
// that maps a caught error into a typed *Error's `message` field.
export const errorMessage = (e: unknown): string => (e as { message?: string } | null)?.message ?? String(e);

// The application-level union the Router surfaces to the serving layer.
// Note: AnswerabilityError is deliberately NOT in AppError. AnswerPolicy consumes it internally and
// FAILS OPEN (ships the grounded answer on a judge outage), so it never surfaces to the serving layer.
export type AppError =
  | RetrievalError
  | LookupError
  | LiveError
  | CostGuardError
  | FreshnessError
  | GroundingError
  | IngestionError
  | AuditLogError
  | ServingError;

// The runtime form of `AppError['kind']`, for the same reason `TIERS` exists: a bare type union is
// invisible at runtime, so nothing could check it against the client's copy - and the client had
// widened `kind` to `string`, discarding it at the HTTP seam.
//
// The two checks below are the whole point. They are compile-time only and cost nothing at
// runtime, but they make this list impossible to let rot: add a member to any of the unions above
// without listing it here and `_everyKindIsListed` stops type-checking; list something that is not
// a real kind and `_nothingExtraIsListed` does. Without them this would be a hand-maintained
// duplicate of the union - the exact failure mode it exists to prevent.
export const APP_ERROR_KINDS = [
  'retrieval/backend-unavailable',
  'retrieval/timeout',
  'retrieval/invalid-query',
  'retrieval/permanent',
  'lookup/not-found',
  'lookup/backend-unavailable',
  'live/timeout',
  'live/unavailable',
  'cost/over-cap',
  'cost/kill-switch',
  'cost/backend-unavailable',
  'freshness/paused',
  'freshness/stale-or-unknown',
  'freshness/backend-unavailable',
  'grounding/backend-unavailable',
  'ingestion/source-unavailable',
  'ingestion/write-failed',
  'audit/backend-unavailable',
  'serving/unexpected',
] as const;

type ListedKind = (typeof APP_ERROR_KINDS)[number];
const _everyKindIsListed: [Exclude<AppError['kind'], ListedKind>] extends [never] ? true : never = true;
const _nothingExtraIsListed: [Exclude<ListedKind, AppError['kind']>] extends [never] ? true : never = true;
void _everyKindIsListed;
void _nothingExtraIsListed;

