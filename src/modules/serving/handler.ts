// Serving handler module: transport-agnostic /query application logic. The API Gateway
// Lambda adapter will own HTTP parsing and the IP allowlist; this module owns response
// shaping plus mandatory ADR-0009 audit logging through a port.
import { match } from '../../core/result/result.js';
import { assertNever } from '../../core/assert.js';
import type { Answer, Query } from '../../core/entities/entities.js';
import type { AppError } from '../../core/errors/errors.js';
import type { Router } from '../router/router.js';
import type { AuditLogPort, QueryAuditOutcome } from '../ports/audit-log-port.js';

// This is the AWS-FREE half of ticket #6: the post-gate API Gateway + Lambda adapter wraps
// it, while the concrete audit sink is hidden behind AuditLogPort. No AWS types here.

export interface QueryRequest {
  readonly text: string;
  readonly sourceIp?: string; // carried for the ADR-0009 audit log (written by the adapter)
  readonly idempotencyKey: string; // guards the org-wide cost counter against retries
}

export interface AnswerBody {
  readonly answer: string;
  readonly citations: Answer['citations'];
  readonly refused: boolean;
}
export interface ErrorBody {
  readonly error: string;
  readonly kind: AppError['kind'];
}

export interface QueryResponse {
  readonly status: number; // generic HTTP-style code — not an AWS type
  readonly body: AnswerBody | ErrorBody;
}

// Exhaustive AppError -> HTTP-style status. No default data arm: assertNever makes a newly
// added error kind a COMPILE error here, so the serving layer can never silently mishandle one.
function statusForError(error: AppError): number {
  switch (error.kind) {
    case 'cost/over-cap':
    case 'cost/kill-switch':
      return 429; // budget/runaway guard tripped (ADR-0007)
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
  const routed = await router.routeWithMetadata(query, req.idempotencyKey);
  const response = match(routed.result, {
    // Serialises successful answers as 200, including graceful refusals as answer bodies.
    ok: (answer): QueryResponse => ({
      status: 200,
      body: { answer: answer.text, citations: answer.citations, refused: answer.refused },
    }),
    // Serialises typed errors without throwing, preserving Result-based error handling.
    err: (error): QueryResponse => ({
      status: statusForError(error),
      body: { error: messageForError(error), kind: error.kind },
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
    trace: routed.result.ok && routed.result.value.refused ? routed.result.value.trace : undefined,
    // Carry the exact-tier fail-soft signal into the audit record so degraded answers are
    // visible for tuning/incident response (Codex review Findings 2 & 3).
    degraded: routed.degraded,
    degradationKind: routed.degradationKind,
  });
  if (!logged.ok) {
    return {
      status: statusForError(logged.error),
      body: { error: messageForError(logged.error), kind: logged.error.kind },
    };
  }
  return response;
}
