// Domain types (GLOSSARY.md). No AWS types here (AGENTS.md rule 3). The Knowledge Base owns
// chunking and ranking, so this models routing, evidence handling and answer policy, not
// retrieval internals.

// Every question takes the answer lane. A runtime list, so `contracts/query-response.contract.json`
// can pin it against the client's copy.
export const TIERS = ['answer'] as const;
export type Tier = (typeof TIERS)[number];
// Identifiers the exact lookup resolves deterministically (semantic search is weak here); a hit
// becomes a `related` link on the answer. `contracts/document-metadata.contract.json` pins the list
// against the ingestion copy.
export const IDENTIFIER_KINDS = ['jira-key', 'feature-flag', 'route', 'service-repo'] as const;
export type IdentifierKind = (typeof IDENTIFIER_KINDS)[number];
export interface Identifier {
  readonly kind: IdentifierKind;
  readonly value: string;
}

export interface Query {
  readonly text: string;
  readonly sourceIp?: string; // for the audit record (ADR-0019)
  // The conversation this question continues. In mode `secret-header` the serving module has
  // already checked that the caller owns it; the generation engine decides whether it can continue it.
  readonly sessionId?: string;
}

// The conversation session a turn ended in. `id` goes back to the caller for the next turn.
// `restarted` is true when the engine could not continue the id the caller sent (malformed,
// expired or unknown), so this turn started a new session.
export interface Session {
  readonly id: string;
  readonly restarted: boolean;
}

export interface QueryClassification {
  readonly tier: Tier;
  readonly identifiers: readonly Identifier[];
}

// A retrieved passage backing an answer.
export interface Passage {
  readonly text: string;
  readonly sourceUri?: string;
  readonly title?: string;
  // Source last-modified as epoch seconds (the `modified_at` metadata), so a citation can say when
  // a fact is from. Absent when the source carried no date.
  readonly modifiedAt?: number;
  // The source's S3 object key (the URI itself for a non-S3 source) and the relevance score where
  // the API returns one (`Retrieve` and the hybrid retriever score every result).
  readonly key?: string;
  readonly score?: number;
}

// Internal pointer from an answer span into Evidence.passages. Resolved to a ResponseCitation
// before it leaves the system.
export interface Citation {
  readonly startIndex: number;
  readonly endIndex: number;
  readonly passageRef: number; // index into Evidence.passages
}

// A citation as returned to the caller: the resolved supporting passage, so "every citation
// references a real passage" can be checked at the API boundary.
export interface ResponseCitation {
  readonly snippet: string;
  readonly title?: string;
  readonly sourceUri?: string;
  readonly modifiedAt?: number; // epoch seconds; absent when the source carried no date
}

// Per-step record of answer generation (for example `no-evidence`), kept for diagnosis.
export interface TraceEvent {
  readonly step: number;
  readonly type: string;
  readonly detail?: string;
}

export interface Evidence {
  readonly passages: readonly Passage[];
  readonly citations: readonly Citation[];
  readonly trace?: readonly TraceEvent[];
  // True when the input-output guardrail blocked the question or the answer. The Answer policy
  // refuses it with its own user text. A masked answer is not a block.
  readonly guardrailBlocked?: boolean;
}

// One retrieved source as the audit record keeps it: its key, its score where the generation path
// has one, and whether the answer cited it.
export interface RetrievalTraceEntry {
  readonly key: string;
  readonly score?: number;
  readonly cited: boolean;
}

// Which retriever the Converse path ran, for the audit record only. `fallback`: a hybrid request
// ran vector-only because the full-text field was not ready.
export interface RetrievalInfo {
  readonly mode: 'semantic' | 'hybrid';
  readonly fallback?: true;
}

// What answer generation hands the Answer policy. An empty `text` is refusal-eligible: the Answer
// policy refuses it before any grounding call.
export interface Draft {
  readonly text: string;
  readonly evidence: Evidence;
  readonly retrievalTrace: readonly RetrievalTraceEntry[];
  // Set when the engine keeps conversations (the conversation store on Converse). Absent
  // otherwise: each turn stands alone.
  readonly session?: Session;
  readonly retrieval?: RetrievalInfo; // absent when no retriever ran (the fake)
  // The Converse path answered but could not save the turn. Audit record only, never the response.
  readonly sessionSaveFailed?: true;
}

export interface Answer {
  readonly text: string;
  readonly citations: readonly ResponseCitation[];
  readonly refused: boolean; // graceful refusal (AGENTS.md rule 5, ADR-0008)
  // Why it refused, or a fail-open judge outage on an answer. Audit record only, never the response.
  readonly trace?: readonly TraceEvent[];
}

// An exact-index hit: a `related` link, never Evidence (D-98).
export interface ExactMatch {
  readonly identifier: Identifier;
  readonly title?: string;
  readonly sourceUri?: string;
}
