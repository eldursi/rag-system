// Pins AGENTS.md rule 5 (one answer gate): an agentic call always sets maxAgentIteration within
// the allowed range, which bounds its cost and latency.
import { describe, it, expect } from 'vitest';
import {
  buildAgenticConfig,
  MIN_AGENT_ITERATION,
  MAX_AGENT_ITERATION,
} from '../../src/modules/agentic/agentic-config.js';

// FITNESS (invariant #5, author-owned): an agentic config can never be built without a
// bounded maxAgentIteration. The type system makes the field required; this asserts the
// runtime guard (rejects outside our allowed range) and the MANAGED default (invariant #7).
// Groups agentic config checks around invalid bounds and the documented MANAGED default.
describe('fitness: maxAgentIteration always bounded (#5)', () => {
  // Verifies under-bounded values are rejected, because unbounded/invalid agentic loops violate
  // the cost and latency controls.
  it('rejects values below the project lower bound', () => {
    expect(() => buildAgenticConfig({ maxAgentIteration: MIN_AGENT_ITERATION - 1 })).toThrow();
    expect(() => buildAgenticConfig({ maxAgentIteration: 0 })).toThrow();
  });

  // Verifies above-ceiling values fail loudly, because silent clamping would hide bad
  // production configuration.
  it('rejects values above our ceiling', () => {
    expect(() => buildAgenticConfig({ maxAgentIteration: MAX_AGENT_ITERATION + 1 })).toThrow();
  });

  // Verifies MANAGED remains the default, because ADR-0006 makes it the cheap baseline until
  // the bake-off proves CUSTOM is needed.
  it('defaults foundationModel to MANAGED (#7)', () => {
    expect(buildAgenticConfig({ maxAgentIteration: 2 }).foundationModel).toEqual({ type: 'MANAGED' });
  });

  // The real bedrock-agentic adapter must route through buildAgenticConfig - assertable only
  // once that adapter exists (blocked by the bake-off gate, ADR-0013/0011).
  it.todo('bedrock-agentic adapter builds its request via buildAgenticConfig - blocked by #7 gate');
});
