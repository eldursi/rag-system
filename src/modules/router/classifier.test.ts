// Classifier tests: lock the intentionally small v1 routing rules from docs/01 §7 so later
// work does not accidentally over-build or weaken exact identifier routing.
import { describe, it, expect } from 'vitest';
import { classify, detectIdentifiers } from './classifier.js';

// Groups classifier behavior around the documented MVP two-lane routing scope.
describe('classifier', () => {
  // Verifies Jira-key detection routes to exact lookup, because semantic retrieval is weak for
  // deterministic identifiers.
  it('routes a Jira identifier to the exact tier', () => {
    const c = classify({ text: 'What is the status of PROJ-1234?' });
    expect(c.tier).toBe('exact');
    expect(c.identifiers.some((i) => i.kind === 'jira-key' && i.value === 'PROJ-1234')).toBe(true);
  });

  // Verifies the other MVP identifier patterns are detected, because the exact tier depends on
  // deterministic extraction before retrieval.
  it('detects a feature flag and a route', () => {
    expect(detectIdentifiers('toggle new_checkout_flag').some((i) => i.kind === 'feature-flag')).toBe(true);
    expect(detectIdentifiers('who owns /api/payments').some((i) => i.kind === 'route')).toBe(true);
  });

  // Verifies plain questions stay agentic by default, matching the documented two-lane MVP
  // until the bake-off justifies a simple lane.
  it('defaults a plain multi-hop question to the agentic tier (v1 two-lane scope)', () => {
    const c = classify({ text: 'How do our services depend on each other?' });
    expect(c.tier).toBe('agentic');
    expect(c.mode).toBe('agentic');
    expect(c.identifiers).toHaveLength(0);
  });
});
