// Every cross-boundary failure is a tagged union member (AGENTS.md rule 4), so callers switch on
// `kind` exhaustively instead of catching exceptions. One union per port keeps the failure
// vocabulary local to the seam it belongs to.

export type RetrievalError =
  // Transient: the same request may succeed on a retry.
  | { kind: 'retrieval/backend-unavailable'; message: string }
  | { kind: 'retrieval/timeout'; message: string }
  // Permanent: a malformed query (our bug), or config/IAM (a denied, missing or Legacy model,
  // a wrong KB id).
  | { kind: 'retrieval/invalid-query'; message: string }
  | { kind: 'retrieval/permanent'; message: string };

// A missed identifier is omitted from the lookup result, not an error.
export type LookupError = { kind: 'lookup/backend-unavailable'; message: string };

export type CostGuardError =
  | { kind: 'cost/over-cap'; reason: string } // org-wide daily query-count cap hit (ADR-0007)
  | { kind: 'cost/kill-switch'; reason: string } // the kill-switch item is engaged
  | { kind: 'cost/backend-unavailable'; message: string };

// The operator pause is the only freshness block; a stale index answers and says so. A failed
// control read fails closed, because it cannot prove the pause is off.
export type FreshnessError =
  | { kind: 'freshness/paused'; reason: string }
  | { kind: 'freshness/backend-unavailable'; message: string };

// A guardrail block is not an error: the grounding port returns it as `grounded: false`.
export type GroundingError = { kind: 'grounding/backend-unavailable'; message: string };

// Grounding asks "is the answer faithful to the evidence"; answerability asks "does the answer
// answer the question, or is it a grounded non-answer". The judge fails open, so this error never
// forces a refusal.
export type AnswerabilityError = { kind: 'answerability/backend-unavailable'; message: string };

// /feedback is its own endpoint, so its error is not part of the /query AppError union.
export type FeedbackError = { kind: 'feedback/backend-unavailable'; message: string };

// The thumbs-down email runs in its own Lambda, off the /feedback path.
export type FeedbackNotifyError = { kind: 'notify/backend-unavailable'; message: string };

// Not in AppError: a session fault fails soft inside ConverseGeneration (a new session, or the
// answer without a saved turn). It reaches the audit record only as a trace event or
// `sessionSaveFailed`.
export type ConversationStoreError = { kind: 'conversation/backend-unavailable'; message: string };

export type AuditLogError = { kind: 'audit/backend-unavailable'; message: string };

// An unexpected exception anywhere below `handleQuery` (an adapter bug, an SDK response shaped
// differently than its types claim). A separate kind so the on-call reader of the audit record
// does not go looking at AWS for our bug.
export type ServingError = { kind: 'serving/unexpected'; message: string };

// Best-effort strings from an unknown thrown value, without assuming Error.
export const errorMessage = (e: unknown): string => (e as { message?: string } | null)?.message ?? String(e);
export const errorName = (e: unknown): string => (e as { name?: string } | null)?.name ?? '';

// The union the Router surfaces to the serving layer. AnswerabilityError is not in it: the
// Answer policy consumes it and fails open.
export type AppError =
  | RetrievalError
  | LookupError
  | CostGuardError
  | FreshnessError
  | GroundingError
  | AuditLogError
  | ServingError;

// The runtime form of `AppError['kind']`, pinned against `contracts/query-response.contract.json`.
// The 2 compile-time checks below fail if this list and the union disagree in either direction.
export const APP_ERROR_KINDS = [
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
] as const;

type ListedKind = (typeof APP_ERROR_KINDS)[number];
const _everyKindIsListed: [Exclude<AppError['kind'], ListedKind>] extends [never] ? true : never = true;
const _nothingExtraIsListed: [Exclude<ListedKind, AppError['kind']>] extends [never] ? true : never = true;
void _everyKindIsListed;
void _nothingExtraIsListed;
