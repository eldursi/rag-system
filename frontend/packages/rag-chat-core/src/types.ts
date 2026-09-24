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
  lane: RagLane;
  latencyMs: number;
  traceId: string;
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
export const RAG_LANES = ['simple', 'exact', 'agentic', 'live'] as const;
export type RagLane = (typeof RAG_LANES)[number] | 'unknown';

/**
 * What to show a colleague for a given lane.
 *
 * The raw value was rendered into the badge as-is, so the UI showed `agentic` - operator
 * vocabulary that means nothing to the person reading it, and a word CONTEXT.md explicitly lists
 * as one to avoid. `null` hides the badge entirely, which is the honest thing to do for a tier
 * this build has no name for.
 */
export function laneLabel(lane: RagLane): string | null {
  switch (lane) {
    case 'simple':
      return 'Doc search';
    case 'exact':
      return 'Exact match';
    case 'agentic':
      return 'Multi-step search';
    case 'live':
      return 'Live Jira';
    case 'unknown':
      return null;
  }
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
