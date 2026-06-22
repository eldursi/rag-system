// FakeCostGuard tests: verify the fake preserves ADR-0007 semantics so Router tests exercise
// realistic org-wide cap behavior before the DynamoDB adapter exists.
import { describe, it, expect } from 'vitest';
import { FakeCostGuard } from './fake-cost-guard.js';

// Groups fake cost-guard behavior around the same decisions the real adapter must preserve.
describe('FakeCostGuard (org-wide cap semantics, ADR-0007)', () => {
  // Verifies idempotent counting and over-cap blocking, because retries must not consume extra
  // budget and new calls must stop when the daily cap is used.
  it('allows under the cap, is idempotent on retry, and blocks once the cap is reached', async () => {
    const guard = new FakeCostGuard(1); // cap of one query

    const first = await guard.authorizeAgenticCall('k1');
    expect(first.ok && first.value.decision).toBe('allowed');

    // Same idempotency key (a retry) must NOT consume more budget.
    const retry = await guard.authorizeAgenticCall('k1');
    expect(retry.ok && retry.value.decision).toBe('allowed');

    // A new key after the cap is used up is blocked.
    const over = await guard.authorizeAgenticCall('k2');
    expect(over.ok && over.value.decision).toBe('blocked');
  });

  // Verifies the kill switch overrides normal capacity, because production needs a hard stop
  // independent of the daily counter.
  it('kill-switch blocks every call (ADR-0007 /rag/kill-switch)', async () => {
    const guard = new FakeCostGuard(2000, true);
    const res = await guard.authorizeAgenticCall('k');
    expect(res.ok && res.value.decision).toBe('blocked');
  });
});
