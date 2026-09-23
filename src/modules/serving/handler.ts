// Serving handler module: transport-agnostic /query application logic. The API Gateway
// Lambda adapter will own HTTP parsing and the IP allowlist; this module owns response
// shaping plus mandatory ADR-0009 audit logging through a port.
import { randomUUID } from 'node:crypto';
import { match } from '../../core/result/result.js';
import { assertNever } from '../../core/assert.js';
import type { Answer, Query, Tier } from '../../core/entities/entities.js';
import type { AppError } from '../../core/errors/errors.js';
import type { Router } from '../router/router.js';
import type { AuditLogPort, QueryAuditOutcome } from '../ports/audit-log-port.js';
import { withRequestDeadline } from '../../adapters/request-deadline.js';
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
    default:
      return assertNever(error);
  }
}

// Converts typed domain errors into user-facing strings so transport adapters do not need
// to know every union member's payload shape.
function messageForError(error: AppError): string {
  if ('reason' in error) return error.reason;
  if ('message' in error) return error.message;
  if ('identifier' in error) return `identifier not found: ${error.identifier}`;
  // Every AppError member carries reason | message | identifier, so this is unreachable;
  // assertNever turns a future member without one of those into a compile error.
  return assertNever(error);
}

// Collapses the router Result into the coarse audit outcome required by ADR-0009, separating
// grounded answers, graceful refusals, and operational/domain errors.
function auditOutcome(result: Awaited<ReturnType<Router['routeWithMetadata']>>['result']): QueryAuditOutcome {
  if (!result.ok) return 'error';
  return result.value.refused ? 'refused' : 'answered';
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
      routed = await router.routeWithMetadata(query);
    } else {
      const timedOut = new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
      });
      try {
        routed = await withRequestDeadline(
          controller.signal,
          () => Promise.race([router.routeWithMetadata(query), timedOut]),
        );
      } catch {
        // The cancellation signal is propagated to every production AWS SDK call by the
        // composition-root client wrappers. Do not wait for a transport to notice it: return the
        // typed timeout while the reserved Lambda time remains available for the audit write.
        if (!controller.signal.aborted) throw new Error('query routing failed outside the request deadline');
        routed = {
          tier: classify(query).tier,
          result: err({ kind: 'retrieval/timeout', message: 'query request deadline exceeded' }),
        };
      }
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
  const latencyMs = Date.now() - start;
  const diagnostics: ResponseDiagnostics = { lane: routed.tier, latencyMs, traceId };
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
        contextUsagePercent:
          routed.retrievedPassages && routed.retrievedPassages > 0
            ? Math.round((answer.citations.length / routed.retrievedPassages) * 100)
            : 0,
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
    idempotencyKey: req.idempotencyKey,
    traceId, // correlate the user-facing response with the audit record
    trace: routed.result.ok && routed.result.value.refused ? routed.result.value.trace : undefined,
    // Carry the exact-tier fail-soft signal into the audit record so degraded answers are
    // visible for tuning/incident response (Codex review Findings 2 & 3).
    degraded: routed.degraded,
    degradationKind: routed.degradationKind,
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
