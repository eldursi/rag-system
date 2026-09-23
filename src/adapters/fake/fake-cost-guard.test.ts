// FakeCostGuard tests: verify the fake preserves ADR-0007 semantics so Router tests exercise
// realistic org-wide cap behavior before the DynamoDB adapter exists.
import { describe, it, expect } from 'vitest';
import { FakeCostGuard } from './fake-cost-guard.js';

// Groups fake cost-guard behavior around the same decisions the real adapter must preserve.
describe('FakeCostGuard (org-wide cap semantics, ADR-0007)', () => {
  // Verifies per-attempt counting and over-cap blocking. A retry can represent a second paid
  // execution, so it must consume a second allowance under ADR-0007's amendment.
  it('allows under the cap and blocks a retry once the cap is reached', async () => {
    const guard = new FakeCostGuard(1); // cap of one query

    const first = await guard.authorizeAgenticCall();
    expect(first.ok && first.value.decision).toBe('allowed');

    const retry = await guard.authorizeAgenticCall();
    expect(retry.ok && retry.value.decision).toBe('blocked');

    const over = await guard.authorizeAgenticCall();
    expect(over.ok && over.value.decision).toBe('blocked');
  });

  // Verifies the kill switch overrides normal capacity, because production needs a hard stop
  // independent of the daily counter.
  it('kill-switch blocks every call (ADR-0007 /rag/kill-switch)', async () => {
    const guard = new FakeCostGuard(2000, true);
    const res = await guard.authorizeAgenticCall();
    expect(res.ok && res.value.decision).toBe('blocked');
  });
});
