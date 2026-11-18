// DynamoCostGuard tests: exercise the atomic-transaction outcomes against a MOCK doc client so
// the authorize/cap/kill-switch mapping is proven with ZERO live AWS calls (ADR-0013).
import { describe, it, expect } from 'vitest';
import { DynamoCostGuard, type DocClient } from './dynamo-cost-guard.js';

const CFG = { tableName: 'cost', dailyCap: 2000, today: () => '2026-06-22', nowEpochSeconds: () => 1_000_000 };

function okClient(): DocClient & { inputs: any[] } {
  const inputs: any[] = [];
  return { inputs, async send(c: any) { inputs.push(c.input); return {}; } };
}

// Builds a TransactionCanceledException whose CancellationReasons fail at the given item index.
function cancelAt(index: number): Error {
  const reasons = [{ Code: 'None' }, { Code: 'None' }];
  reasons[index] = { Code: 'ConditionalCheckFailed' };
  return Object.assign(new Error('cancelled'), { name: 'TransactionCanceledException', CancellationReasons: reasons });
}

function conflict(): Error {
  return Object.assign(new Error('cancelled'), {
    name: 'TransactionCanceledException',
    CancellationReasons: [{ Code: 'None' }, { Code: 'TransactionConflict' }],
  });
}

describe('DynamoCostGuard (mock client, no AWS calls)', () => {
  // A clean transaction => allowed, and it carries only the kill-switch and daily-counter checks.
  it('allows and atomically records a call', async () => {
    const client = okClient();
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall();
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.decision).toBe('allowed');
    const items = client.inputs[0].TransactItems;
    expect(items).toHaveLength(2);
    expect(items[1].Update.Key.pk).toBe('count#2026-06-22');
    expect(items[1].Update.ExpressionAttributeValues[':cap']).toBe(2000);
  });

  // Kill-switch item engaged => the ConditionCheck (item 0) fails => blocked.
  it('blocks when the kill-switch is engaged', async () => {
    const client: DocClient = { async send() { throw cancelAt(0); } };
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall();
    expect(res.ok).toBe(true);
    if (res.ok && res.value.decision === 'blocked') expect(res.value.reason).toMatch(/kill-switch/);
    else expect.fail('expected blocked');
  });

  // Counter Update (item 1) fails the cap condition => blocked (over cap).
  it('blocks when the org-wide daily cap is reached', async () => {
    const client: DocClient = { async send() { throw cancelAt(1); } };
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall();
    expect(res.ok).toBe(true);
    if (res.ok && res.value.decision === 'blocked') expect(res.value.reason).toMatch(/cap/);
    else expect.fail('expected blocked');
  });

  // Each UTC day uses a fresh counter key. The client key is not part of admission, so rollover
  // needs only the day bucket—not an idempotency-expiry state machine.
  it('uses a fresh counter key after UTC day rollover', async () => {
    let day = '2026-06-22';
    const client = okClient();
    const guard = new DynamoCostGuard(client, { ...CFG, today: () => day });
    await guard.authorizeAgenticCall();
    day = '2026-06-23';
    await guard.authorizeAgenticCall();
    expect(client.inputs.map((input) => input.TransactItems[1].Update.Key.pk)).toEqual([
      'count#2026-06-22',
      'count#2026-06-23',
    ]);
  });

  // Model concurrent contenders around Dynamo's one atomic transaction: the simulated service
  // admits exactly one counter update and rejects the rest at cap, never returning a free retry.
  it('maps concurrent counter contention to one allowance and one cap block', async () => {
    let admitted = false;
    const client: DocClient = {
      async send() {
        if (!admitted) {
          admitted = true;
          return {};
        }
        throw cancelAt(1);
      },
    };
    const guard = new DynamoCostGuard(client, { ...CFG, dailyCap: 1 });
    const results = await Promise.all([guard.authorizeAgenticCall(), guard.authorizeAgenticCall()]);
    expect(results.map((result) => result.ok && result.value.decision).sort()).toEqual(['allowed', 'blocked']);
  });

  // dailyCap <= 0 blocks BEFORE any write, closing the missing-counter off-by-one.
  it('blocks immediately for a non-positive cap without calling DynamoDB', async () => {
    const client = okClient();
    const res = await new DynamoCostGuard(client, { ...CFG, dailyCap: 0 }).authorizeAgenticCall();
    expect(res.ok).toBe(true);
    if (res.ok && res.value.decision === 'blocked') expect(res.value.cause).toBe('cap');
    else expect.fail('expected blocked');
    expect(client.inputs).toHaveLength(0); // no write attempted
  });

  // Review M1: a TransactionConflict cancellation wrote nothing, so the guard retries it (at most 2
  // more times) instead of failing the query with a 502.
  it('retries a TransactionConflict cancellation and then allows', async () => {
    let calls = 0;
    const client: DocClient = {
      async send() {
        calls += 1;
        if (calls === 1) throw conflict();
        return {};
      },
    };
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall();
    expect(calls).toBe(2);
    expect(res.ok && res.value.decision).toBe('allowed');
  });

  it('gives up after 3 TransactionConflict cancellations with cost/backend-unavailable', async () => {
    let calls = 0;
    const client: DocClient = { async send() { calls += 1; throw conflict(); } };
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall();
    expect(calls).toBe(3);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('cost/backend-unavailable');
  });

  // Invariant #4: a non-transaction failure becomes a typed CostGuardError, never throws.
  it('maps a backend failure to cost/backend-unavailable without throwing', async () => {
    const client: DocClient = { async send() { throw Object.assign(new Error('throttled'), { name: 'ProvisionedThroughputExceededException' }); } };
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall();
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('cost/backend-unavailable');
  });
});
