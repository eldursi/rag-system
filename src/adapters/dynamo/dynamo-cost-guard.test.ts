// DynamoCostGuard tests: exercise the kill-switch read and the counter update against MOCK doc
// clients, so the authorize/cap/kill-switch mapping is proven with ZERO live AWS calls (ADR-0013).
// Design (ADR-0007 amendment 2026-11-25, D-138): 1 strongly consistent GetItem on the kill switch,
// then 1 conditional UpdateItem on the day counter. No transaction.
import { describe, it, expect } from 'vitest';
import { DynamoCostGuard, type DocClient } from './dynamo-cost-guard.js';

const noSleep = async (): Promise<void> => {};
const CFG = {
  tableName: 'cost',
  dailyCap: 2000,
  today: () => '2026-06-22',
  nowEpochSeconds: () => 1_000_000,
  sleep: noSleep,
};

type Input = Record<string, any>;
const isGet = (input: Input): boolean => input.UpdateExpression === undefined;

// A mock doc client: `onGet` answers the kill-switch read, `onUpdate` the counter update.
function mockClient(
  onGet: (input: Input) => unknown = () => ({}),
  onUpdate: (input: Input) => unknown = () => ({}),
): DocClient & { inputs: Input[]; gets: Input[]; updates: Input[] } {
  const inputs: Input[] = [];
  const gets: Input[] = [];
  const updates: Input[] = [];
  return {
    inputs,
    gets,
    updates,
    async send(c: any) {
      inputs.push(c.input);
      if (isGet(c.input)) {
        gets.push(c.input);
        return onGet(c.input);
      }
      updates.push(c.input);
      return onUpdate(c.input);
    },
  };
}

const awsError = (name: string): Error => Object.assign(new Error(name), { name });
const engaged = (value: unknown) => () => ({ Item: { pk: 'killswitch', engaged: value } });

describe('DynamoCostGuard (mock client, no AWS calls)', () => {
  it('reads the kill switch with a strongly consistent GetItem, then updates the counter', async () => {
    const client = mockClient();
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall();
    expect(res.ok && res.value.decision).toBe('allowed');
    expect(client.inputs).toHaveLength(2);
    expect(client.gets[0]).toEqual({ TableName: 'cost', Key: { pk: 'killswitch' }, ConsistentRead: true });
    const update = client.updates[0]!;
    expect(update.Key.pk).toBe('count#2026-06-22');
    expect(update.UpdateExpression).toBe('ADD #c :one SET #ttl = :ttl');
    expect(update.ConditionExpression).toBe('attribute_not_exists(#c) OR #c < :cap');
    expect(update.ExpressionAttributeValues[':cap']).toBe(2000);
    expect(update.ExpressionAttributeValues[':ttl']).toBe(1_000_000 + 2 * 86_400);
  });

  it('sends the kill-switch read to the read client and the counter update to the write client', async () => {
    const write = mockClient();
    const read = mockClient();
    await new DynamoCostGuard(write, CFG, read).authorizeAgenticCall();
    expect(read.gets).toHaveLength(1);
    expect(read.updates).toHaveLength(0);
    expect(write.gets).toHaveLength(0);
    expect(write.updates).toHaveLength(1);
  });

  it('blocks when the kill switch is engaged and does not touch the counter', async () => {
    const client = mockClient(engaged(true));
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall();
    if (res.ok && res.value.decision === 'blocked') {
      expect(res.value.cause).toBe('kill-switch');
      expect(res.value.reason).toMatch(/kill-switch/);
    } else expect.fail('expected blocked');
    expect(client.updates).toHaveLength(0);
  });

  // Same rule as the old ConditionCheck `attribute_not_exists(engaged) OR engaged = false`: a value
  // that is not exactly false cannot prove the switch is off, so the guard fails closed.
  it('blocks on a non-boolean engaged value (fail closed)', async () => {
    const client = mockClient(engaged('yes'));
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall();
    expect(res.ok && res.value.decision === 'blocked' && res.value.cause).toBe('kill-switch');
    expect(client.updates).toHaveLength(0);
  });

  it('allows when the kill-switch item exists with engaged=false', async () => {
    const client = mockClient(engaged(false));
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall();
    expect(res.ok && res.value.decision).toBe('allowed');
  });

  it('maps a failed kill-switch read to cost/backend-unavailable and does not touch the counter', async () => {
    const client = mockClient(() => { throw awsError('InternalServerError'); });
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall();
    expect(!res.ok && res.error.kind).toBe('cost/backend-unavailable');
    expect(client.updates).toHaveLength(0);
  });

  it('blocks when the org-wide daily cap is reached (ConditionalCheckFailedException)', async () => {
    const client = mockClient(undefined, () => { throw awsError('ConditionalCheckFailedException'); });
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall();
    if (res.ok && res.value.decision === 'blocked') {
      expect(res.value.cause).toBe('cap');
      expect(res.value.reason).toMatch(/cap/);
    } else expect.fail('expected blocked');
    expect(client.updates).toHaveLength(1); // a failed condition is never retried
  });

  // Each UTC day uses a fresh counter key; the client key is not part of admission.
  it('uses a fresh counter key after UTC day rollover', async () => {
    let day = '2026-06-22';
    const client = mockClient();
    const guard = new DynamoCostGuard(client, { ...CFG, today: () => day });
    await guard.authorizeAgenticCall();
    day = '2026-06-23';
    await guard.authorizeAgenticCall();
    expect(client.updates.map((input) => input.Key.pk)).toEqual(['count#2026-06-22', 'count#2026-06-23']);
  });

  // Concurrent conditional UpdateItem calls on one item serialize in DynamoDB; each sees the latest
  // count. The simulated service admits exactly one update and rejects the rest at the cap.
  it('maps concurrent counter contention to one allowance and one cap block', async () => {
    let admitted = false;
    const client = mockClient(undefined, () => {
      if (!admitted) {
        admitted = true;
        return {};
      }
      throw awsError('ConditionalCheckFailedException');
    });
    const guard = new DynamoCostGuard(client, { ...CFG, dailyCap: 1 });
    const results = await Promise.all([guard.authorizeAgenticCall(), guard.authorizeAgenticCall()]);
    expect(results.map((result) => result.ok && result.value.decision).sort()).toEqual(['allowed', 'blocked']);
  });

  // dailyCap <= 0 blocks BEFORE any call, closing the missing-counter off-by-one.
  it('blocks immediately for a non-positive cap without calling DynamoDB', async () => {
    const client = mockClient();
    const res = await new DynamoCostGuard(client, { ...CFG, dailyCap: 0 }).authorizeAgenticCall();
    expect(res.ok && res.value.decision === 'blocked' && res.value.cause).toBe('cap');
    expect(client.inputs).toHaveLength(0);
  });

  // A throttled request was rejected before it wrote, so a retry cannot double-count. The guard
  // retries it in code (the write client makes 1 SDK attempt), with full jitter.
  it.each(['ThrottlingException', 'ProvisionedThroughputExceededException', 'RequestLimitExceeded'])(
    'retries a throttled counter update (%s) with full-jitter backoff, then allows',
    async (name) => {
      let calls = 0;
      const delays: number[] = [];
      const client = mockClient(undefined, () => {
        calls += 1;
        if (calls <= 2) throw awsError(name);
        return {};
      });
      const guard = new DynamoCostGuard(client, {
        ...CFG,
        random: () => 0.5,
        sleep: async (ms: number) => { delays.push(ms); },
      });
      const res = await guard.authorizeAgenticCall();
      expect(res.ok && res.value.decision).toBe('allowed');
      expect(calls).toBe(3);
      expect(client.gets).toHaveLength(1); // the kill switch is read once
      // Full jitter: random(0,1) x base x 2^retry, base 50 ms.
      expect(delays).toEqual([25, 50]);
    },
  );

  it('gives up after 2 throttling retries with cost/backend-unavailable', async () => {
    const client = mockClient(undefined, () => { throw awsError('ThrottlingException'); });
    const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall();
    expect(client.updates).toHaveLength(3);
    expect(!res.ok && res.error.kind).toBe('cost/backend-unavailable');
  });

  // A 500 or a timeout on UpdateItem may have written (DynamoDB error-handling docs). A retry could
  // count twice, so the guard fails closed with no retry.
  it.each(['InternalServerError', 'TimeoutError', 'TransactionConflictException'])(
    'does not retry a counter update that failed with %s',
    async (name) => {
      const client = mockClient(undefined, () => { throw awsError(name); });
      const res = await new DynamoCostGuard(client, CFG).authorizeAgenticCall();
      expect(client.updates).toHaveLength(1);
      expect(!res.ok && res.error.kind).toBe('cost/backend-unavailable');
    },
  );
});
