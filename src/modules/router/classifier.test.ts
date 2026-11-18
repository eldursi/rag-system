// Classifier tests: lock the intentionally small v1 rules from docs/01 §7. Identifiers drive the
// exact lookup for `related` links; every question takes the one answer lane (D-53).
import { describe, it, expect } from 'vitest';
import { classify, detectIdentifiers } from './classifier.js';

// Groups classifier behavior around the one-lane scope (D-53).
describe('classifier', () => {
  // Verifies a Jira key is detected for the exact lookup, but the question still takes the answer
  // lane: identifiers produce `related` links, they do not choose a lane (D-53).
  it('detects a Jira identifier and keeps the answer lane', () => {
    const c = classify({ text: 'What is the status of PROJ-1234?' });
    expect(c.tier).toBe('agentic');
    expect(c.identifiers.some((i) => i.kind === 'jira-key' && i.value === 'PROJ-1234')).toBe(true);
  });

  // Verifies the other MVP identifier patterns are detected, because the exact lookup for
  // `related` links depends on deterministic extraction.
  it('detects a feature flag and a route', () => {
    expect(detectIdentifiers('toggle new_checkout_flag').some((i) => i.kind === 'feature-flag')).toBe(true);
    expect(detectIdentifiers('who owns /api/payments').some((i) => i.kind === 'route')).toBe(true);
  });

  // Verifies a plain question takes the one answer lane and detects no identifiers (D-53).
  it('defaults a plain question to the agentic tier with no identifiers', () => {
    const c = classify({ text: 'How do our services depend on each other?' });
    expect(c.tier).toBe('agentic');
    expect(c.identifiers).toHaveLength(0);
  });
});
