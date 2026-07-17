// Enforces hard invariant #5 (CLAUDE.md): an agentic call ALWAYS sets maxAgentIteration —
// min 2, never unbounded. Centralised here as a pure builder so the (future) AWS adapter
// physically cannot construct an agentic runtime request without a bounded iteration
// count. AWS-free by design (ADR-0013): this is the invariant, not the API call.

export const MIN_AGENT_ITERATION = 2; // project lower bound; target AWS minimum remains VERIFY
export const MAX_AGENT_ITERATION = 3; // our ceiling — the cost knob on CUSTOM (ADR-0006)

// foundationModelType: MANAGED unless a slice pins a modelArn (invariant #7). The choice belongs
// to ADR-0004/0006's open measured FM comparison — separate from ADR-0017's (decided)
// retrieval-engine choice.
export type FoundationModel =
  | { readonly type: 'MANAGED' }
  | { readonly type: 'CUSTOM'; readonly modelArn: string };

export interface AgenticConfig {
  readonly maxAgentIteration: number;
  readonly foundationModel: FoundationModel;
}

export interface AgenticConfigInput {
  // Required, not optional: the type system itself forbids omitting the iteration bound.
  readonly maxAgentIteration: number;
  readonly foundationModel?: FoundationModel;
}

// Builds the bounded agentic-runtime configuration in one place so future AWS adapters cannot
// omit maxAgentIteration or silently exceed the project cost/latency ceiling.
export function buildAgenticConfig(input: AgenticConfigInput): AgenticConfig {
  const n = input.maxAgentIteration;
  if (!Number.isInteger(n) || n < MIN_AGENT_ITERATION) {
    // Fail loudly rather than silently allow an unbounded/under-bounded loop.
    throw new Error(`maxAgentIteration must be an integer >= ${MIN_AGENT_ITERATION} (got ${n})`);
  }
  if (n > MAX_AGENT_ITERATION) {
    // Cost-control configuration should be explicit; silently clamping hides caller mistakes.
    throw new Error(`maxAgentIteration must be <= ${MAX_AGENT_ITERATION} (got ${n})`);
  }
  return {
    maxAgentIteration: n,
    foundationModel: input.foundationModel ?? { type: 'MANAGED' },
  };
}
