// DynamoCostGuard tests: exercise the atomic-transaction outcomes against a MOCK doc client so
// the authorize/idempotency/cap/kill-switch mapping is proven with ZERO live AWS calls (ADR-0013).
import { describe, it, expect } from 'vitest';
import { DynamoCostGuard, type DocClient } from './dynamo-cost-guard.js';

const CFG = { tableName: 'cost', dailyCap: 2000, today: () => '2026-06-22', nowEpochSeconds: () => 1_000_000 };

function okClient(): DocClient & { inputs: any[] } {
  const inputs: any[] = [];
  return { inputs, async send(c: any) { inputs.push(c.input); return {}; } };
}

// Builds a TransactionCanceledException whose CancellationReasons fail at the given item index.
function cancelAt(index: number): Error {
  const reasons = [{ Code: 'None' }, { Code: 'None' }, { Code: 'None' }];
  reasons[index] = { Code: 'ConditionalCheckFailed' };
  return Object.assign(new Error('cancelled'), { name: 'TransactionCanceledException', CancellationReasons: reasons });
}

describe('DynamoCostGuard (mock client, no AWS calls)', () => {
  // A clean transaction => allowed, and it carries the three condition-checked items.
  it('allows and atomically records a call', async () => {
    const client = okClient();
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall('k1');
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.decision).toBe('allowed');
    const items = client.inputs[0].TransactItems;
    expect(items).toHaveLength(3);
    expect(items[1].Put.Item.pk).toBe('idem#k1');
    expect(items[2].Update.Key.pk).toBe('count#2026-06-22');
    expect(items[2].Update.ExpressionAttributeValues[':cap']).toBe(2000);
  });

  // Kill-switch item engaged => the ConditionCheck (item 0) fails => blocked.
  it('blocks when the kill-switch is engaged', async () => {
    const client: DocClient = { async send() { throw cancelAt(0); } };
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall('k2');
    expect(res.ok).toBe(true);
    if (res.ok && res.value.decision === 'blocked') expect(res.value.reason).toMatch(/kill-switch/);
    else expect.fail('expected blocked');
  });

  // Idempotency Put (item 1) fails => this key already counted => allowed, not double-charged.
  it('treats a repeated idempotency key as an allowed retry', async () => {
    const client: DocClient = { async send() { throw cancelAt(1); } };
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall('k3');
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.decision).toBe('allowed');
  });

  // Counter Update (item 2) fails the cap condition => blocked (over cap).
  it('blocks when the org-wide daily cap is reached', async () => {
    const client: DocClient = { async send() { throw cancelAt(2); } };
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall('k4');
    expect(res.ok).toBe(true);
    if (res.ok && res.value.decision === 'blocked') expect(res.value.reason).toMatch(/cap/);
    else expect.fail('expected blocked');
  });

  // dailyCap <= 0 blocks BEFORE any write, closing the missing-counter off-by-one (Codex H2).
  it('blocks immediately for a non-positive cap without calling DynamoDB', async () => {
    const client = okClient();
    const res = await new DynamoCostGuard(client, { ...CFG, dailyCap: 0 }).authorizeAgenticCall('k0');
    expect(res.ok).toBe(true);
    if (res.ok && res.value.decision === 'blocked') expect(res.value.cause).toBe('cap');
    else expect.fail('expected blocked');
    expect(client.inputs).toHaveLength(0); // no write attempted
  });

  // The idempotency item uses a SHORT ttl (default 15 min) to bound key-reuse cap bypass (Codex H1).
  it('writes the idempotency item with a short ttl', async () => {
    const client = okClient();
    await new DynamoCostGuard(client, CFG).authorizeAgenticCall('k6');
    const idemItem = client.inputs[0].TransactItems[1].Put.Item;
    expect(idemItem.ttl).toBe(1_000_000 + 900); // nowEpochSeconds() + 900s
  });

  // Invariant #4: a non-transaction failure becomes a typed CostGuardError, never throws.
  it('maps a backend failure to cost/backend-unavailable without throwing', async () => {
    const client: DocClient = { async send() { throw Object.assign(new Error('throttled'), { name: 'ProvisionedThroughputExceededException' }); } };
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall('k5');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('cost/backend-unavailable');
  });
});
