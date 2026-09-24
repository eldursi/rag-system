// Serving handler module: transport-agnostic /query application logic. The API Gateway
// Lambda adapter will own HTTP parsing and the IP allowlist; this module owns response
// shaping plus mandatory ADR-0009 audit logging through a port.
import { randomUUID } from 'node:crypto';
import { match } from '../../core/result/result.js';
import { assertNever } from '../../core/assert.js';
import type { Answer, Query, Tier } from '../../core/entities/entities.js';
import { errorMessage, type AppError } from '../../core/errors/errors.js';
import type { Router } from '../router/router.js';
import type { AuditLogPort, QueryAuditOutcome } from '../ports/audit-log-port.js';
import { withRequestDeadline } from './request-deadline.js';
import { classify } from '../router/classifier.js';
import { err } from '../../core/result/result.js';

// This is the AWS-FREE half of ticket #6: the post-gate API Gateway + Lambda adapter wraps
// it, while the concrete audit sink is hidden behind AuditLogPort. No AWS types here.

export interface QueryRequest {
  readonly text: string;
  readonly sourceIp?: string; // carried for the ADR-0009 audit log (written by the adapter)
  readonly idempotencyKey: string; // caller correlation carried into the required audit record
  // Correlation id echoed back in the response and (later) into the audit log so a user-visible
  // answer can be tied to server logs. Supplied by the adapter (API Gateway request id); the
  // handler mints one if absent so every response still carries a traceId.
  readonly traceId?: string;
  // Set only by the Lambda edge. It leaves time for the required audit write before the hard
  // Lambda timeout; local callers intentionally run without a transport deadline.
  readonly deadlineMs?: number;
}

// Diagnostics carried on EVERY /query response (answer or error) so the UI can show the routed
// lane, round-trip time, and a correlation id without a second call (response v2, docs/10).
export interface ResponseDiagnostics {
  readonly lane: Tier; // which tier answered (exact | simple | agentic | live)
  readonly latencyMs: number; // server-measured routing time
  readonly traceId: string; // correlation id for support / log lookup
}

export interface AnswerBody extends ResponseDiagnostics {
  readonly answer: string;
  readonly citations: Answer['citations'];
  readonly refused: boolean;
  // True when the answer shipped from a degraded path (exact fail-soft) - surfaced so the UI can
  // badge it, mirroring the audit record (Codex review Findings 2 & 3).
  readonly degraded: boolean;
  // Share of retrieved passages the answer actually cited, 0–100 ("percentage of context" from
  // docs/10). 0 on a refusal (nothing cited) or when no context was retrieved.
  readonly contextUsagePercent: number;
}
export interface ErrorBody extends ResponseDiagnostics {
  readonly error: string;
  readonly kind: AppError['kind'];
}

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
    case 'freshness/stale-or-unknown':
    case 'freshness/backend-unavailable':
      return 503; // evidence safety gate: retry only after verified resume/freshness
    case 'lookup/not-found':
      return 400;
    case 'retrieval/timeout':
    case 'live/timeout':
      return 504;
    case 'retrieval/invalid-query': // our query-shaping/backend-contract bug, NOT a caller error
    case 'retrieval/backend-unavailable':
    case 'retrieval/permanent': // permanent backend/config/permission failure (AccessDenied / wrong KB)
    case 'lookup/backend-unavailable':
    case 'cost/backend-unavailable':
    case 'grounding/backend-unavailable':
    case 'live/unavailable':
    case 'ingestion/source-unavailable':
    case 'ingestion/write-failed':
      return 502;
    case 'audit/backend-unavailable':
      return 502;
    case 'serving/unexpected': // our bug, surfaced as ours rather than leaking a bare 502
      return 502;
    default:
      return assertNever(error);
  }
}

// The CALLER-FACING sentence for a typed domain error.
//
// This used to return `error.reason` / `error.message` verbatim, which quietly made two internal
// strings public:
//
//   - `freshness/paused` carries `answering is paused: <reason>`, where <reason> is FREE TEXT an
//     operator types at the CLI when withdrawing a document. An operator pausing answering to pull
//     a confidential runbook was broadcasting that sentence to every employee who asked a question.
//   - `retrieval/permanent` and every `*/backend-unavailable` carry the raw AWS SDK message. A real
//     `AccessDeniedException` reads `User: arn:aws:sts::<account>:assumed-role/... is not
//     authorized to perform: bedrock:RetrieveAndGenerate on resource: ...knowledge-base/<id>` -
//     account id, role ARN, knowledge-base id, all rendered in the UI.
//
// Fixed HERE rather than in the frontend deliberately. The frontend was faithfully rendering what
// the API sent; sanitising there would have left the raw string in the HTTP response body, visible
// in devtools and to every other client of `/query` (the standalone SPA, the `/`-served console,
// and anything built later). The boundary that owes the caller a safe string is this one.
//
// Exhaustive, with no default data arm, mirroring `statusForError` above: a newly added error kind
// is a COMPILE error here rather than a silent fall-through to a leaky default. The operator detail
// is NOT discarded - `operatorDetailForError` below carries it into the audit record, which is
// where an operator can actually act on it. `traceId` is already in every response body, so a user
// reporting a problem still hands support an exact key into that record.
function messageForError(error: AppError): string {
  switch (error.kind) {
    // Caller-actionable: the identifier is the user's own input, so echoing it tells them which
    // part of their question we could not resolve.
    case 'lookup/not-found':
      return `No indexed document matches ${error.identifier}.`;

    // Caller-actionable: they need to know it is a budget, not a fault, and when it clears.
    case 'cost/over-cap':
      return 'The daily query allowance for this service has been used up. It resets tomorrow.';
    case 'cost/kill-switch':
      return 'This service has been paused by an operator and is not answering questions right now.';

    // Deliberately NOT the operator's reason. "Please try again later" is all a colleague can act
    // on, and the reason itself is often the sensitive part (see the header comment).
    case 'freshness/paused':
      return 'Answering is paused while the document index is being updated. Please try again later.';
    case 'freshness/stale-or-unknown':
      return 'Answers are paused because the document index could not be confirmed up to date. '
        + 'Please try again later.';

    // Our problem, not theirs: say so, and say it is being seen.
    case 'retrieval/timeout':
    case 'live/timeout':
      return 'The search took too long and was stopped. Please try again.';
    case 'retrieval/invalid-query':
      return 'That question could not be processed. Try rephrasing it.';
    case 'retrieval/permanent':
    case 'retrieval/backend-unavailable':
    case 'lookup/backend-unavailable':
    case 'cost/backend-unavailable':
    case 'freshness/backend-unavailable':
    case 'grounding/backend-unavailable':
    case 'live/unavailable':
    case 'audit/backend-unavailable':
    case 'ingestion/source-unavailable':
    case 'ingestion/write-failed':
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
  if ('identifier' in error) return `identifier not found: ${error.identifier}`;
  return assertNever(error);
}

// Collapses the router Result into the coarse audit outcome required by ADR-0009, separating
// grounded answers, graceful refusals, and operational/domain errors.
function auditOutcome(result: Awaited<ReturnType<Router['routeWithMetadata']>>['result']): QueryAuditOutcome {
  if (!result.ok) return 'error';
  return result.value.refused ? 'refused' : 'answered';
}

// Turns an unexpected rejection into a routed result, so the caller still gets the ordinary
// response-and-audit path. The tier is recomputed rather than guessed: `classify` is pure and
// deterministic, so it yields the same lane the Router would have used.
function unexpectedResult(query: Query, reason: unknown): Awaited<ReturnType<Router['routeWithMetadata']>> {
  return {
    tier: classify(query).tier,
    result: err({ kind: 'serving/unexpected', message: errorMessage(reason) }),
  };
}

// Drives one query through the Router, writes the ADR-0009 audit record, and shapes a
// serialisable response. A graceful refusal is a 200 with refused=true (invariant R1).
export async function handleQuery(
  router: Router,
  auditLog: AuditLogPort,
  req: QueryRequest,
): Promise<QueryResponse> {
  const query: Query = { text: req.text, sourceIp: req.sourceIp };
  const traceId = req.traceId ?? randomUUID();
  const start = Date.now();
  const controller = req.deadlineMs === undefined ? undefined : new AbortController();
  const timer = controller
    ? setTimeout(() => controller.abort(new Error('query request deadline exceeded')), req.deadlineMs)
    : undefined;
  let routed: Awaited<ReturnType<Router['routeWithMetadata']>>;
  try {
    if (!controller) {
      // Guarded for the same reason as the deadline branch below: this function's whole contract
      // is that it RETURNS a QueryResponse. An unexpected rejection here used to propagate out of
      // handleQuery, past the audit write, past the Lambda adapter (which does not wrap this
      // call), and out as a bare API Gateway 502 - no body, no traceId, and no audit record, on
      // the one path where you most want all three. ADR-0009 requires every request to be logged.
      routed = await router.routeWithMetadata(query).catch((reason) => unexpectedResult(query, reason));
    } else {
      const timedOut = new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
      });
      try {
        routed = await withRequestDeadline(
          controller.signal,
          () => Promise.race([router.routeWithMetadata(query), timedOut]),
        );
      } catch (reason) {
        // The cancellation signal is propagated to every production AWS SDK call by the
        // composition-root client wrappers. Do not wait for a transport to notice it: return the
        // typed timeout while the reserved Lambda time remains available for the audit write.
        routed = controller.signal.aborted
          ? {
              tier: classify(query).tier,
              result: err({ kind: 'retrieval/timeout', message: 'query request deadline exceeded' }),
            }
          : // NOT the deadline, so something below threw for a reason of its own. This used to
            // `throw new Error(...)` out of a function contracted never to throw, which skipped
            // the audit write entirely. Typed instead, so the ordinary path runs: caller-safe
            // copy, a traceId, and a record an operator can find.
            unexpectedResult(query, reason);
      }
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
  const latencyMs = Date.now() - start;
  const diagnostics: ResponseDiagnostics = { lane: routed.tier, latencyMs, traceId };
  // Derived once, for BOTH the response and the audit record. Computing them separately is how a
  // support conversation and the audit trail end up describing the same answer differently.
  const answered = routed.result.ok ? routed.result.value : undefined;
  const contextUsagePercent =
    answered && routed.retrievedPassages && routed.retrievedPassages > 0
      ? Math.round((answered.citations.length / routed.retrievedPassages) * 100)
      : 0;
  // URIs only - a snippet would copy document text into the audit store. A citation without a
  // sourceUri (the adapter leaves it absent when the result carried no location) is dropped rather
  // than recorded as a blank, so the list reflects what is actually traceable.
  const citedUris = answered
    ? answered.citations.map((c) => c.sourceUri).filter((u): u is string => typeof u === 'string')
    : undefined;
  const response = match(routed.result, {
    // Serialises successful answers as 200, including graceful refusals as answer bodies.
    ok: (answer): QueryResponse => ({
      status: 200,
      body: {
        ...diagnostics,
        answer: answer.text,
        citations: answer.citations,
        refused: answer.refused,
        degraded: routed.degraded ?? false,
        // Percentage of retrieved context the answer cited: cited passages / retrieved passages.
        // 0 when nothing was retrieved (denominator absent) or nothing cited (refusal).
        contextUsagePercent,
      },
    }),
    // Serialises typed errors without throwing, preserving Result-based error handling.
    err: (error): QueryResponse => ({
      status: statusForError(error),
      body: { ...diagnostics, error: messageForError(error), kind: error.kind },
    }),
  });

  const logged = await auditLog.recordQuery({
    timestamp: new Date().toISOString(),
    sourceIp: req.sourceIp,
    queryText: req.text,
    tier: routed.tier,
    outcome: auditOutcome(routed.result),
    status: response.status,
    errorKind: routed.result.ok ? undefined : routed.result.error.kind,
    // The internal string the response no longer carries. Kept here so an operator keeps the
    // AWS failure message / pause reason that `messageForError` deliberately withholds.
    errorDetail: routed.result.ok ? undefined : operatorDetailForError(routed.result.error),
    idempotencyKey: req.idempotencyKey,
    traceId, // correlate the user-facing response with the audit record
    trace: routed.result.ok && routed.result.value.refused ? routed.result.value.trace : undefined,
    // Carry the exact-tier fail-soft signal into the audit record so degraded answers are
    // visible for tuning/incident response (Codex review Findings 2 & 3).
    degraded: routed.degraded,
    degradationKind: routed.degradationKind,
    // What the answer actually rested on. Without these a flagged answer cannot be diagnosed: the
    // record would say "answered" and nothing about the evidence behind it.
    citedUris,
    contextUsagePercent: answered ? contextUsagePercent : undefined,
    liveDegraded: routed.liveDegraded, // Jira live overlay soft-failed (ticket #13)
  });
  if (!logged.ok) {
    return {
      status: statusForError(logged.error),
      body: { ...diagnostics, error: messageForError(logged.error), kind: logged.error.kind },
    };
  }
  return response;
}
