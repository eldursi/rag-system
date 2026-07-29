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
  /** Epoch SECONDS (matches the backend `modified_at` sidecar); freshness signal for the cited source. */
  modifiedAt?: number;
}

/** A successful `/query` response (response v2). */
export interface RagAnswer {
  answer: string;
  citations: RagCitation[];
  refused: boolean;
  degraded: boolean;
  contextUsagePercent: number;
  lane: string;
  latencyMs: number;
  traceId: string;
}

/** An error shape returned by `/query` (non-2xx, or missing `answer`). */
export interface RagError {
  error: string;
  kind: string;
  lane?: string;
  latencyMs?: number;
  traceId?: string;
}

/** Discriminated result of a `RagClient.query()` call. Never thrown — always returned. */
export type RagResult =
  | { ok: true; answer: RagAnswer }
  | { ok: false; status: number; error: RagError };

export type FeedbackVerdict = 'up' | 'down';

export interface RagFeedbackInput {
  traceId: string;
  verdict: FeedbackVerdict;
  comment?: string;
}

export interface RagFeedbackResult {
  ok: boolean;
}
