// Serving handler module: transport-agnostic /query application logic. The API Gateway Lambda
// adapter owns HTTP parsing; this module projects each request's one outcome into the response
// and the audit record (D-69), and applies the ADR-0019 audit failure policy. The audit sink is
// hidden behind AuditLogPort, so no AWS types appear here (AGENTS.md rule 3).
import { randomUUID } from 'node:crypto';
import { err, match, ok, type Result } from '../../core/result/result.js';
import { assertNever } from '../../core/assert.js';
import type { Answer, Query, Tier } from '../../core/entities/entities.js';
import { errorMessage, type AppError, type AuditLogError } from '../../core/errors/errors.js';
import type { QueryOutcome, RelatedLink, Router } from '../router/router.js';
import type { AuditLogPort, QueryAuditEvent } from '../ports/audit-log-port.js';
import type { IndexStatus } from '../ports/freshness-gate-port.js';
import { withRequestDeadline } from './request-deadline.js';
import { openSession, sealSession, sessionHash, type SessionBinding } from './session-binding.js';

export interface QueryRequest {
  readonly text: string;
  readonly sourceIp?: string; // carried for the ADR-0019 audit log (written by the adapter)
  readonly idempotencyKey: string; // caller correlation carried into the required audit record
  // Correlation id echoed back in the response and written into the audit log so a user-visible
  // answer can be tied to server logs. Supplied by the adapter (API Gateway request id); the
  // handler mints one if absent so every response still carries a traceId.
  readonly traceId?: string;
  // Set only by the Lambda edge. It leaves time for the required audit write before the hard
  // Lambda timeout; local callers intentionally run without a transport deadline.
  readonly deadlineMs?: number;
  // The conversation to continue (ticket 70, D-120): the `x-rag-session-id` header as the caller
  // sent it, trimmed. With a SessionBinding (mode `secret-header`, D-122) it must be a token sealed
  // for this caller; otherwise the generation engine decides whether it can continue it.
  readonly sessionId?: string;
}

// Diagnostics carried on EVERY /query response (answer or error) so the UI can show the routed
// lane, round-trip time, and a correlation id without a second call.
export interface ResponseDiagnostics {
  readonly lane: Tier; // always 'answer' since D-53 (renamed from 'agentic', D-155); the type is the declared union
  readonly latencyMs: number; // server-measured routing time
  readonly traceId: string; // correlation id for support / log lookup
}

export interface AnswerBody extends ResponseDiagnostics {
  readonly answer: string;
  readonly citations: Answer['citations'];
  readonly refused: boolean;
  // Always false since D-53: the exact fail-soft path it reported was removed with the exact lane.
  // Kept so the response shape and its clients do not change in the same step.
  readonly degraded: boolean;
  // Documents the exact lookup found that the answer does not cite: links, never citations (D-53).
  readonly related: readonly RelatedLink[];
  // Share of retrieved passages the answer actually cited, 0–100. 0 on a refusal (nothing cited)
  // or when no context was retrieved.
  readonly contextUsagePercent: number;
  // How old and how complete the index behind this answer or Refusal is (D-75).
  readonly index: IndexStatus;
  // The conversation session this turn ended in (ticket 70, D-120). The caller sends it back as
  // `x-rag-session-id` to ask a follow-up. In mode `secret-header` it is a token sealed for the
  // caller, not Bedrock's raw id (D-122). Absent when the engine keeps no sessions (Converse).
  readonly sessionId?: string;
}
export interface ErrorBody extends ResponseDiagnostics {
  readonly error: string;
  readonly kind: AppError['kind'];
  // Present whenever the freshness gate read the index (the operator pause included); absent when
  // that read failed, the run timed out, or the request was refused at the edge.
  readonly index?: IndexStatus;
}

// An answer always passes the freshness gate, so `outcome.index` is set. If it were not, the index
// age is unknown, and unknown reads as stale (D-75).
const UNKNOWN_INDEX: IndexStatus = { updatedAt: null, stale: true, partial: false };

export interface QueryResponse {
  readonly status: number; // generic HTTP-style code - not an AWS type
  readonly body: AnswerBody | ErrorBody;
}

// Exhaustive AppError -> HTTP-style status. No default data arm: assertNever makes a newly
// added error kind a COMPILE error here, so the serving layer can never silently mishandle one.
function statusForError(error: AppError): number {
  switch (error.kind) {
    case 'cost/over-cap':
    case 'cost/kill-switch':
      return 429; // budget/runaway guard tripped (ADR-0007)
    case 'freshness/paused':
    case 'freshness/backend-unavailable':
      return 503; // operator pause (or its state cannot be read): retry after the operator resumes
    case 'retrieval/timeout':
      return 504;
    case 'retrieval/invalid-query': // our query-shaping/backend-contract bug, NOT a caller error
    case 'retrieval/backend-unavailable':
    case 'retrieval/permanent': // permanent backend/config/permission failure (AccessDenied / wrong KB)
    case 'lookup/backend-unavailable':
    case 'cost/backend-unavailable':
    case 'grounding/backend-unavailable':
      return 502;
    case 'audit/backend-unavailable':
      return 502;
    case 'serving/unexpected': // our bug, surfaced as ours rather than leaking a bare 502
      return 502;
    default:
      return assertNever(error);
  }
}

// The CALLER-FACING sentence for a typed domain error (D-36). It never echoes `reason` or
// `message`: those hold the operator's free-text pause reason and raw AWS messages (account id,
// role ARN, KB id). The boundary that owes the caller a safe string is this one, not the frontend.
// Exhaustive like `statusForError`; `operatorDetailForError` keeps the detail for the audit record.
function messageForError(error: AppError): string {
  switch (error.kind) {
    // Caller-actionable: they need to know it is a budget, not a fault, and when it clears.
    case 'cost/over-cap':
      return 'The daily query allowance for this service has been used up. It resets tomorrow.';
    case 'cost/kill-switch':
      return 'This service has been paused by an operator and is not answering questions right now.';

    // Deliberately NOT the operator's reason. "Please try again later" is all a colleague can act
    // on, and the reason itself is often the sensitive part (see the header comment).
    case 'freshness/paused':
      return 'Answering is paused while the document index is being updated. Please try again later.';

    // Our problem, not theirs: say so, and say it is being seen.
    case 'retrieval/timeout':
      return 'The search took too long and was stopped. Please try again.';
    case 'retrieval/invalid-query':
      return 'That question could not be processed. Try rephrasing it.';
    case 'retrieval/permanent':
    case 'retrieval/backend-unavailable':
    case 'lookup/backend-unavailable':
    case 'cost/backend-unavailable':
    case 'freshness/backend-unavailable':
    case 'grounding/backend-unavailable':
    case 'audit/backend-unavailable':
    case 'serving/unexpected':
      return 'Something went wrong on our side and the question was not answered. '
        + 'Please try again shortly.';

    default:
      return assertNever(error);
  }
}

// The internal detail the caller must NOT see, preserved for the audit record. Sanitising the
// response without this would have traded a privacy leak for a diagnosability hole: the operator
// pause reason and the AWS failure message are exactly what an operator needs, they just belong in
// the audit trail rather than in a colleague's browser.
function operatorDetailForError(error: AppError): string {
  if ('reason' in error) return error.reason;
  if ('message' in error) return error.message;
  return assertNever(error);
}

// One /query request as the serving module sees it: everything the two projections read (D-69).
// `routed` reached the Query pipeline; `rejected` was refused at the edge before it.
export type ServedQuery = RoutedQuery | RejectedQuery;

export interface RoutedQuery {
  readonly kind: 'routed';
  readonly request: QueryRequest;
  readonly traceId: string;
  readonly latencyMs: number;
  readonly outcome: QueryOutcome;
  // How this turn's session reaches the caller and the audit record (D-122). Absent when the
  // turn ended in no session.
  readonly conversation?: ConversationTurn;
  // D-122: the caller's session token was not sealed for it, so the turn started a new session.
  readonly sessionOwnerMismatch: boolean;
}

interface ConversationTurn {
  readonly token: string; // what the response returns: the raw id, or a token sealed for the caller
  readonly hash: string; // what the audit record keeps (`sessionHash`)
  readonly restarted: boolean;
}

// A request the edge refused (bad origin, content type or body). It has no tier and no traceId.
export interface RejectedQuery {
  readonly kind: 'rejected';
  readonly status: number;
  readonly note: string; // why the edge refused it; the edge kind is not an AppError kind
  readonly queryText: string;
  readonly idempotencyKey: string;
  readonly sourceIp?: string;
}

// The audit failure policy, stated once (ADR-0019): a request that reached the Query pipeline
// fails closed (no audit record, no answer); an edge rejection is logged best effort, so audit
// backend trouble cannot turn a flood of 400s into 5xx responses.
const AUDIT_FAILURE_POLICY = { routed: 'fail-closed', rejected: 'best-effort' } as const;

// Share of retrieved passages the answer cited, 0-100. Read by both projections, so a support
// conversation and the audit trail cannot describe the same answer differently.
function contextUsagePercent({ result, retrievedPassages }: QueryOutcome): number {
  return result.ok && retrievedPassages && retrievedPassages > 0
    ? Math.round((result.value.citations.length / retrievedPassages) * 100)
    : 0;
}

function diagnosticsOf(served: RoutedQuery): ResponseDiagnostics {
  return { lane: served.outcome.tier, latencyMs: served.latencyMs, traceId: served.traceId };
}

function errorResponse(diagnostics: ResponseDiagnostics, error: AppError, index?: IndexStatus): QueryResponse {
  return {
    status: statusForError(error),
    body: { ...diagnostics, error: messageForError(error), kind: error.kind, ...(index ? { index } : {}) },
  };
}

// Projection 1: the HTTP response. A graceful refusal is a 200 with refused=true (ADR-0008).
function toResponse(served: RoutedQuery): QueryResponse {
  const { outcome } = served;
  const diagnostics = diagnosticsOf(served);
  return match(outcome.result, {
    ok: (answer): QueryResponse => ({
      status: 200,
      body: {
        ...diagnostics,
        answer: answer.text,
        citations: answer.citations,
        refused: answer.refused,
        degraded: false,
        related: outcome.related ?? [],
        contextUsagePercent: contextUsagePercent(outcome),
        index: outcome.index ?? UNKNOWN_INDEX,
        ...(served.conversation ? { sessionId: served.conversation.token } : {}),
      },
    }),
    err: (error) => errorResponse(diagnostics, error, outcome.index),
  });
}

// Projection 2: the audit record. The one builder for both request kinds.
function toAuditRecord(served: ServedQuery): QueryAuditEvent {
  const timestamp = new Date().toISOString();
  if (served.kind === 'rejected') {
    const { status, note, queryText, idempotencyKey, sourceIp } = served;
    return { timestamp, sourceIp, queryText, outcome: 'rejected', status, note, idempotencyKey };
  }
  const { request, traceId, latencyMs, outcome, conversation } = served;
  const { result } = outcome;
  const answer = result.ok ? result.value : undefined;
  return {
    timestamp,
    sourceIp: request.sourceIp,
    queryText: request.text,
    tier: outcome.tier,
    outcome: answer ? (answer.refused ? 'refused' : 'answered') : 'error',
    status: result.ok ? 200 : statusForError(result.error),
    errorKind: result.ok ? undefined : result.error.kind,
    // The internal string the response does not carry. Kept here so an operator keeps the AWS
    // failure message / pause reason that `messageForError` deliberately withholds.
    errorDetail: result.ok ? undefined : operatorDetailForError(result.error),
    idempotencyKey: request.idempotencyKey,
    traceId, // correlate the user-facing response with the audit record
    trace: answer?.trace, // a refusal's reason, or a fail-open judge outage on an answer (D-105)
    // What the answer rested on. URIs only - a snippet would copy document text into the audit
    // store. A citation without a sourceUri is dropped rather than recorded as a blank. Absent on
    // an error: "cited nothing" and "never got that far" are different statements.
    citedUris: answer?.citations.map((c) => c.sourceUri).filter((u): u is string => typeof u === 'string'),
    contextUsagePercent: answer ? contextUsagePercent(outcome) : undefined,
    latencyMs,
    retrievalTrace: outcome.retrievalTrace,
    lookupFault: outcome.lookupFault,
    // Ticket 70 (D-120), D-122: a hash of the session Bedrock returned, never a raw id or token.
    sessionHash: conversation?.hash,
    sessionRestarted: conversation?.restarted,
    sessionOwnerMismatch: served.sessionOwnerMismatch ? true : undefined,
    retrievalMode: outcome.retrieval?.mode,
    hybridFallback: outcome.retrieval?.fallback,
    sessionSaveFailed: outcome.sessionSaveFailed,
  };
}

// Writes the audit record under the failure policy of the request's kind. A thrown write is a
// failed write: under fail-closed it still withholds the answer rather than escaping as a bare 502.
async function writeAudit(auditLog: AuditLogPort, served: ServedQuery): Promise<Result<void, AuditLogError>> {
  let written: Result<void, AuditLogError>;
  try {
    written = await auditLog.recordQuery(toAuditRecord(served));
  } catch (reason) {
    written = err({ kind: 'audit/backend-unavailable', message: errorMessage(reason) });
  }
  return AUDIT_FAILURE_POLICY[served.kind] === 'best-effort' ? ok(undefined) : written;
}

// Logs a request the edge rejected. Best effort (ADR-0019): it never fails.
export async function auditRejected(auditLog: AuditLogPort, rejected: Omit<RejectedQuery, 'kind'>): Promise<void> {
  await writeAudit(auditLog, { kind: 'rejected', ...rejected });
}

// Drives one query through the Query pipeline, writes its audit record and returns its response.
// It never throws: the pipeline returns an outcome for every request, including a timeout.
// `binding` is set only in mode `secret-header` (D-122): the session is then bound to the caller.
export async function handleQuery(
  router: Router,
  auditLog: AuditLogPort,
  req: QueryRequest,
  binding?: SessionBinding,
): Promise<QueryResponse> {
  // A token not sealed for this caller is not continued: the turn starts a new session (fail soft).
  const sessionId = req.sessionId && binding ? openSession(req.sessionId, binding) : req.sessionId;
  const sessionOwnerMismatch = req.sessionId !== undefined && req.sessionId !== '' && sessionId === undefined;
  const query: Query = { text: req.text, sourceIp: req.sourceIp, ...(sessionId ? { sessionId } : {}) };
  const traceId = req.traceId ?? randomUUID();
  const start = Date.now();
  let outcome: QueryOutcome;
  if (req.deadlineMs === undefined) {
    outcome = await router.run(query);
  } else {
    // Only the answer-producing work runs under the deadline; the audit write below runs outside it.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('query request deadline exceeded')), req.deadlineMs);
    try {
      outcome = await withRequestDeadline(controller.signal, () => router.run(query, controller.signal));
    } finally {
      clearTimeout(timer);
    }
  }
  const { session } = outcome;
  const conversation: ConversationTurn | undefined = session
    ? {
        token: binding ? sealSession(session.id, binding) : session.id,
        hash: sessionHash(session.id),
        restarted: session.restarted || sessionOwnerMismatch,
      }
    : undefined;
  const served: RoutedQuery = {
    kind: 'routed',
    request: req,
    traceId,
    latencyMs: Date.now() - start,
    outcome,
    ...(conversation ? { conversation } : {}),
    sessionOwnerMismatch,
  };
  const logged = await writeAudit(auditLog, served);
  if (!logged.ok) return errorResponse(diagnosticsOf(served), logged.error, outcome.index);
  return toResponse(served);
}
