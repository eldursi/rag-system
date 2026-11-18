// Unit test for the budget circuit-breaker (infra/lambdas/circuit-breaker). Exercises the
// client-injected core (engageKillSwitch) with a fake doc client - zero live AWS (ADR-0013).
import { describe, it, expect, vi } from 'vitest';
import { engageKillSwitch, handleBudgetEvent, type DocClient } from '../infra/lambdas/circuit-breaker/index.js';
import { BREAKER_UNRECOGNISED_LOG_EVENT } from '../infra/config.js';

function fakeDoc(): DocClient & { puts: Record<string, unknown>[] } {
  const puts: Record<string, unknown>[] = [];
  return {
    puts,
    async send(command: unknown) {
      puts.push((command as { input: Record<string, unknown> }).input);
      return {};
    },
  };
}

describe('circuit-breaker engageKillSwitch', () => {
  it('writes the kill-switch item the cost guard checks (pk=killswitch, engaged=true)', async () => {
    const doc = fakeDoc();
    await engageKillSwitch(doc, {
      tableName: 'cost-table',
      partitionKeyName: 'pk',
      killSwitchKey: 'killswitch',
      nowIso: '2026-06-22T03:00:00.000Z',
    });
    expect(doc.puts).toHaveLength(1);
    const put = doc.puts[0] as { TableName: string; Item: Record<string, unknown> };
    expect(put.TableName).toBe('cost-table');
    // Must match what DynamoCostGuard reads: pk='killswitch', engaged=true (its ConditionCheck is
    // `attribute_not_exists(engaged) OR engaged = :false`, so engaged=true blocks every call).
    expect(put.Item).toMatchObject({ pk: 'killswitch', engaged: true, engagedBy: 'budget-circuit-breaker' });
    expect(put.Item.engagedAt).toBe('2026-06-22T03:00:00.000Z');
  });

  it('honors a custom partition key / kill-switch key', async () => {
    const doc = fakeDoc();
    await engageKillSwitch(doc, { tableName: 't', partitionKeyName: 'id', killSwitchKey: 'KILL', nowIso: 'x' });
    expect((doc.puts[0] as { Item: Record<string, unknown> }).Item).toMatchObject({ id: 'KILL', engaged: true });
  });
});

describe('circuit-breaker handleBudgetEvent with an unrecognised message', () => {
  const config = {
    killSwitch: { tableName: 't', partitionKeyName: 'pk', killSwitchKey: 'killswitch', nowIso: '2026-11-18T00:00:00.000Z' },
    expected: { topicArn: 'arn:aws:sns:eu-west-1:123456789012:budget-topic', accountId: '123456789012' },
  };
  const event = {
    Records: [
      { EventSource: 'aws:sns', Sns: { TopicArn: config.expected.topicArn, Message: 'Budgets changed its wording' } },
    ],
  };

  it('does not engage, and logs one RAG_BREAKER_UNRECOGNISED line with the reason', async () => {
    const doc = fakeDoc();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const outcome = await handleBudgetEvent(doc, config, event);
    const logged = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes(BREAKER_UNRECOGNISED_LOG_EVENT));
    warn.mockRestore();
    expect(outcome.engaged).toBe(false);
    expect(doc.puts).toHaveLength(0);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain('not an AWS Budgets notification');
  });
});
