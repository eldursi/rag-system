// AuditLogPort contract: records the coarse request audit data required by ADR-0019 while
// keeping the concrete sink (CloudWatch or another immutable store) outside core/modules.
import type { RetrievalTraceEntry, Tier, TraceEvent } from '../../core/entities/entities.js';
import type { AppError, AuditLogError } from '../../core/errors/errors.js';
import type { Result } from '../../core/result/result.js';

// 'rejected' = the request failed edge validation (bad JSON/body/missing idempotency key) before
// it reached the Router, so it has no Tier (ADR-0019 logs EVERY request).
export type QueryAuditOutcome = 'answered' | 'refused' | 'error' | 'rejected';

export interface QueryAuditEvent {
  readonly timestamp: string;
  readonly sourceIp?: string;
  readonly queryText: string;
  // Optional: a 'rejected' edge request never got classified, so it has no Tier.
  readonly tier?: Tier;
  readonly outcome: QueryAuditOutcome;
  readonly status: number;
  readonly errorKind?: AppError['kind'];
  // Free-text reason for a 'rejected' request (the edge validation kind isn't an AppError kind).
  readonly note?: string;
  // The internal failure detail withheld from the caller: the raw AWS SDK message, or the
  // operator's free-text pause reason. The response body carries only caller-safe copy, so this
  // is the ONLY place the actual cause survives - without it, sanitising the response would have
  // made real failures undiagnosable.
  readonly errorDetail?: string;
  readonly idempotencyKey: string;
  // Correlation id echoed to the caller in the response (response v2) so a reported answer can be
  // found in the audit trail. Absent on edge-rejected requests logged before the id is minted.
  readonly traceId?: string;
  readonly trace?: readonly TraceEvent[];
  // WHICH documents the answer cited, and how much of the retrieved context it used.
  //
  // Without these the audit record cannot explain an answer. A user flags a bad one with 👎 and a
  // traceId (ADR-0002 harvesting); the operator looks it up and sees the question, the lane and
  // "answered" - but not whether retrieval fetched the wrong documents or the model misread the
  // right ones. Those have different fixes, and the record could not tell them apart.
  //
  // URIs ONLY, deliberately: a snippet would copy document text into a second store with its own
  // retention, and the sourceUri already identifies the document. `queryText` above is already the
  // more sensitive field.
  readonly citedUris?: readonly string[];
  // cited passages / retrieved passages, 0-100. Mirrors the value the caller receives, so a
  // support conversation and the audit trail describe the same answer. 0 on a refusal.
  readonly contextUsagePercent?: number;
  // Server-measured routing time, the same value the response reports. The latency metric reads it.
  readonly latencyMs?: number;
  // What retrieval returned, so a retrieval failure can be told apart from a generation failure
  // (D-76): keys, scores where the generation path has them, cited flags. RetrieveAndGenerate
  // exposes only its cited references, without scores. Absent when generation never ran.
  readonly retrievalTrace?: readonly RetrievalTraceEntry[];
  // D-98: why the exact lookup failed, when it did. The answer went out without `related` links,
  // so this is the only record that the links were withheld rather than absent.
  readonly lookupFault?: string;
  // Ticket 70 (D-120), D-122: the lowercase hex SHA-256 of the session id this turn ended in, so an
  // operator can read a conversation turn by turn. Never the raw id and never the caller's header:
  // whoever holds a raw id could continue the conversation (Codex review H1).
  readonly sessionHash?: string;
  // True when the caller sent a session it could not continue (malformed, expired, unknown, or not
  // its own) and this turn started a new session. Absent when no session came back.
  readonly sessionRestarted?: boolean;
  // D-122: true when, in mode `secret-header`, the caller sent a session token that was not sealed
  // for it (another user's token, a tampered token, a raw id, or one sealed under a replaced proxy
  // secret). The turn started a new session. Absent otherwise.
  readonly sessionOwnerMismatch?: boolean;
  // D-180: the retriever the Converse path ran (`semantic` or `hybrid`), and true when a hybrid
  // request fell back to vector-only because the full-text field was not ready. Absent on
  // RetrieveAndGenerate and when generation never ran.
  readonly retrievalMode?: 'semantic' | 'hybrid';
  readonly hybridFallback?: boolean;
  // D-180: true when the Converse path answered but could not save the turn, so the next follow-up
  // in this session lacks it. Absent otherwise.
  readonly sessionSaveFailed?: boolean;
}

// External-boundary port (ADR-0019/ADR-0012): the production adapter writes to CloudWatch or
// another immutable audit sink. This is the MVP substitute for per-user audit.
export interface AuditLogPort {
  // Persists one /query audit event so the no-SSO MVP still has incident-response visibility.
  recordQuery(event: QueryAuditEvent): Promise<Result<void, AuditLogError>>;
}
