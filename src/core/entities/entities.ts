// Ubiquitous-language types (docs/04_domain_model.md + CONTEXT.md). No AWS types here -
// the managed backend's shapes never leak into core (AGENTS.md rule 3). Several concepts that
// were "ours" in the self-managed design (chunking, merge, sufficiency) are now managed,
// so this models routing, evidence handling, and answer policy - not retrieval internals.

// Runtime-first, type derived. A bare type union is invisible at runtime, so nothing could check
// it against the client's copy of the same list - and the client had widened `lane` to `string`,
// silently discarding the union at the HTTP seam. Deriving `Tier` from `TIERS` keeps one source
// of truth here, and `contracts/query-response.contract.json` pins it against the client's.
export const TIERS = ['simple', 'exact', 'answer', 'live'] as const;
export type Tier = (typeof TIERS)[number];
// Identifiers the exact lookup resolves deterministically (semantic search is weak here); a hit
// becomes a `related` link on the answer (D-53).
// Runtime-first like TIERS: `contracts/sidecar-metadata.contract.json` pins the list against the
// ingestion copy (ingestion/gitlab_export/models.py, review #7).
export const IDENTIFIER_KINDS = ['jira-key', 'feature-flag', 'route', 'service-repo'] as const;
export type IdentifierKind = (typeof IDENTIFIER_KINDS)[number];
export interface Identifier {
  readonly kind: IdentifierKind;
  readonly value: string;
}

export interface Query {
  readonly text: string;
  // Logged for the audit control (ADR-0019); no per-user identity in MVP.
  readonly sourceIp?: string;
  readonly filters?: Readonly<Record<string, string>>;
  // userId stays optional/unused in MVP (ADR-0019/ADR-0010 accepted risk).
  readonly userId?: string;
  // The conversation this question continues (ticket 70, D-120): the engine session id an earlier
  // answer returned. In mode `secret-header` the serving module has already checked that the caller
  // owns it (D-122). Unchecked here; the generation engine decides whether it can continue it.
  readonly sessionId?: string;
}

// The conversation session a turn ended in (ticket 70, D-120). `id` is the engine's own session id,
// returned to the caller for the next turn. `restarted` is true when the caller sent an id the
// engine could not continue (malformed, expired or unknown), so this turn started a new session.
export interface Session {
  readonly id: string;
  readonly restarted: boolean;
}

export interface QueryClassification {
  readonly tier: Tier;
  readonly identifiers: readonly Identifier[];
}

// A retrieved passage backing an answer. For managed sources the KB owns chunking/ranking;
// we only wrap the returned passage plus its citation pointer.
export interface Passage {
  readonly text: string;
  readonly sourceUri?: string;
  readonly title?: string;
  // Source last-modified as epoch SECONDS (from the `modified_at` metadata sidecar, slice 5/6).
  // Surfaced so the answer/citation can say WHEN a fact is from; absent when the source carried no date.
  readonly modifiedAt?: number;
  // Knowledge Base results only (ticket 47): the source's S3 object key (the URI itself for a
  // non-S3 source) and, where the API returns one, the relevance score. `Retrieve` returns a score
  // for every result; RetrieveAndGenerate's cited references carry none.
  readonly key?: string;
  readonly score?: number;
}

// Thin INTERNAL pointer: managed citations are index spans into the returned results. Used inside
// Evidence; resolved to a ResponseCitation before it leaves the system.
export interface Citation {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly passageRef: number; // index into Evidence.passages
}

// A citation as returned to the CALLER: the resolved supporting passage, so C1 ("every citation
// references a real passage") is verifiable at the API boundary - unlike the internal Citation,
// which is just an index that means different things per tier (passage-span vs answer-span).
// Answer-text highlight offsets are a deliberate v2 (their meaning differs across tiers).
export interface ResponseCitation {
  readonly snippet: string;
  readonly title?: string;
  readonly sourceUri?: string;
  // Source last-modified (epoch seconds) so the caller/UI can show a freshness date - the
  // user-facing "when" (slice 6). Absent when the source carried no date.
  readonly modifiedAt?: number;
}

// Per-step record of answer generation (for example `no-evidence`, D-108), surfaced for diagnosis.
export interface TraceEvent {
  readonly step: number;
  readonly type: string;
  readonly detail?: string;
}

export interface Evidence {
  readonly passages: readonly Passage[];
  readonly citations: readonly Citation[];
  readonly trace?: readonly TraceEvent[];
  // True when the input-output guardrail blocked the question or the answer (ticket 72, D-155). The
  // Answer policy refuses it with its own user text. A masked answer is not a block.
  readonly guardrailBlocked?: boolean;
}

// One retrieved source as the audit log will record it (ticket 22 reads it): its key, its score
// where the generation path has one, and whether the answer cited it. RetrieveAndGenerate exposes
// only its cited references, without scores; `Retrieve` (the Converse path) exposes every result.
export interface RetrievalTraceEntry {
  readonly key: string;
  readonly score?: number;
  readonly cited: boolean;
}

// What answer generation hands the Answer policy (ticket 47, D-68): the generated text, the
// Evidence it rests on, and the retrieval trace. Evidence carries no generated text any more.
// An empty `text` is refusal-eligible: the Answer policy refuses it before any grounding call.
// Which retriever the Converse path ran (D-180), for the audit record only. `fallback`: a hybrid
// request ran vector-only because the full-text field was not ready (never silent, D-53).
export interface RetrievalInfo {
  readonly mode: 'semantic' | 'hybrid';
  readonly fallback?: true;
}

export interface Draft {
  readonly text: string;
  readonly evidence: Evidence;
  readonly retrievalTrace: readonly RetrievalTraceEntry[];
  // Set by an engine that keeps conversations: RetrieveAndGenerate in Bedrock (D-120), Converse in
  // its conversation store when one is configured (D-180). Absent otherwise: each turn stands alone.
  readonly session?: Session;
  // Set by the Converse path (D-180); absent on RetrieveAndGenerate, which has 1 fixed retriever.
  readonly retrieval?: RetrievalInfo;
  // D-180: the Converse path answered but could not save the turn, so the next follow-up lacks it.
  // Audit record only (`sessionSaveFailed`), never the response.
  readonly sessionSaveFailed?: true;
}

export interface Answer {
  readonly text: string;
  // Resolved, caller-facing citations (provenance), NOT internal index pointers.
  readonly citations: readonly ResponseCitation[];
  // Graceful refusal when evidence is insufficient/ungrounded (AGENTS.md rule 5, ADR-0008).
  readonly refused: boolean;
  // Internal diagnostic trace for refusals (and a fail-open judge outage, D-105); not returned to
  // callers, but logged for tuning.
  readonly trace?: readonly TraceEvent[];
}

export interface ExactMatch {
  readonly identifier: Identifier;
  readonly passage: Passage;
}
