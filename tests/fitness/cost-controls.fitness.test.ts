// Pins AGENTS.md rule 6 (cost, ADR-0007 layer 3, ADR-0018): the four cost-control guarantees the
// money backstop depends on. Each `it` here is written to FAIL if the specific guard it
// names is removed - they were mutation-tested one by one, because a guard test that passes
// both with and without the guard is worse than no test (this repo has shipped two of those).
//
//   1. The Budgets SNS topic policy is CONFINED to this account's budgets (confused-deputy).
//   2. The circuit breaker VALIDATES the message before engaging, and fails safe when it cannot.
//   3. Engaging the kill-switch ALERTS the ops topic (it used to go dark silently).
//   4. The daily cap is the deliberately conservative day-one number, not the legacy 2000.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';
import { buildApp } from '../../infra/app.js';
import { DEFAULT_DAILY_CAP, KILL_SWITCH_ENGAGED_LOG_EVENT } from '../../infra/config.js';
import {
  handleBudgetEvent,
  identifyBudgetNotification,
  type DocClient,
} from '../../infra/lambdas/circuit-breaker/index.js';

const ACCOUNT = '123456789012';
const TOPIC_ARN = 'arn:aws:sns:eu-west-1:123456789012:RagRetrievalStack-CostControlBudgetAlarmTopic';

// The text shape AWS Budgets actually delivers over SNS today.
function budgetMessage(accountId = ACCOUNT, budgetName = 'RagDailyBudget'): string {
  return [
    'AWS Budget Notification September 23, 2026',
    `AWS Account ${accountId}`,
    '',
    `You have exceeded the budgeted amount for budget: ${budgetName}.`,
    'Budgeted Amount: $50.00',
    'Alert Amount: $50.00',
    'ACTUAL Amount: $61.24',
  ].join('\n');
}

function snsEvent(overrides: { message?: string; topicArn?: string; eventSource?: string } = {}): unknown {
  return {
    Records: [
      {
        EventSource: overrides.eventSource ?? 'aws:sns',
        Sns: { TopicArn: overrides.topicArn ?? TOPIC_ARN, Message: overrides.message ?? budgetMessage() },
      },
    ],
  };
}

const expected = { topicArn: TOPIC_ARN, accountId: ACCOUNT };

function fakeDoc(): DocClient & { puts: unknown[] } {
  const puts: unknown[] = [];
  return { puts, async send(command: unknown) { puts.push(command); return {}; } };
}

const killSwitch = { tableName: 't', partitionKeyName: 'pk', killSwitchKey: 'killswitch', nowIso: '2026-09-23T00:00:00.000Z' };

// One synthesized pair reused across the CDK assertions (synth is the slow part).
const app = new App();
const ingestion = buildIngestionStack(app, false);
const retrieval = buildRetrievalStack(app, ingestion, false);
const retrievalT = Template.fromStack(retrieval);

// Pulls the `budgets.amazonaws.com` SNS:Publish statement out of whatever topic policies the
// stack synthesized, so the assertions below are about that statement specifically.
function budgetsPublishStatement(): Record<string, unknown> {
  const policies = retrievalT.findResources('AWS::SNS::TopicPolicy');
  const statements = Object.values(policies).flatMap((p) => {
    const doc = (p.Properties as { PolicyDocument?: { Statement?: unknown[] } }).PolicyDocument;
    return (doc?.Statement ?? []) as Record<string, unknown>[];
  });
  const matches = statements.filter((s) => JSON.stringify(s.Principal ?? {}).includes('budgets.amazonaws.com'));
  expect(matches, 'no budgets.amazonaws.com publish statement found').toHaveLength(1);
  return matches[0];
}

describe('fitness: cost controls - Budgets topic policy is confined to this account (#14)', () => {
  // GUARD 1a. Without `aws:SourceAccount`, ANY AWS account that learns the topic ARN can point a
  // $0.01 budget at it and trip our kill-switch - a remote, unauthenticated full outage.
  it('restricts SNS:Publish to budget notifications originating in THIS account', () => {
    const conditions = budgetsPublishStatement().Condition as Record<string, Record<string, unknown>> | undefined;
    expect(conditions, 'budgets publish statement is unconditioned').toBeTruthy();
    expect(conditions?.StringEquals?.['aws:SourceAccount']).toEqual({ Ref: 'AWS::AccountId' });
  });

  // GUARD 1b. `aws:SourceArn` must be an ArnLike WILDCARD over this account's budgets. AWS never
  // documents the exact budget ARN Budgets emits, so a StringEquals on a full ARN silently drops
  // every notification and takes the kill-switch offline with no error anywhere. And Budgets is
  // GLOBAL: the region segment is empty (`arn:aws:budgets::<account>:budget/*`).
  it('matches this account budget ARNs by wildcard, with the empty (global) region segment', () => {
    const conditions = budgetsPublishStatement().Condition as Record<string, Record<string, unknown>> | undefined;
    const sourceArn = conditions?.ArnLike?.['aws:SourceArn'];
    expect(sourceArn, 'aws:SourceArn is not an ArnLike condition').toBeTruthy();
    const rendered = JSON.stringify(sourceArn);
    expect(rendered).toContain('arn:aws:budgets::'); // empty region segment - Budgets is global
    expect(rendered).toContain(':budget/*'); // wildcard, never a pinned budget ARN
    expect(rendered).toContain('AWS::AccountId');
    // The rejected alternative: a StringEquals on a full budget ARN fails CLOSED and silently.
    expect(conditions?.StringEquals?.['aws:SourceArn']).toBeUndefined();
  });

  // GUARD 1c. AWS documents that server-side encryption on a Budgets target topic breaks delivery
  // unless the KMS key policy also grants budgets.amazonaws.com - i.e. encrypting it here would
  // silently disable the backstop. Locked so a blanket "encrypt every topic" sweep trips this.
  it('leaves the Budgets topic unencrypted (SSE breaks Budgets delivery without extra KMS grants)', () => {
    const topics = retrievalT.findResources('AWS::SNS::Topic');
    const policies = retrievalT.findResources('AWS::SNS::TopicPolicy');
    const budgetTopicRefs = new Set(
      Object.values(policies)
        .filter((p) => JSON.stringify(p.Properties).includes('budgets.amazonaws.com'))
        .flatMap((p) => JSON.stringify((p.Properties as { Topics?: unknown }).Topics).match(/[A-Za-z0-9]+/g) ?? []),
    );
    const budgetTopics = Object.entries(topics).filter(([id]) => budgetTopicRefs.has(id));
    expect(budgetTopics.length, 'could not resolve the Budgets topic').toBeGreaterThan(0);
    for (const [id, t] of budgetTopics) {
      const properties = (t.Properties ?? {}) as { KmsMasterKeyId?: unknown };
      expect(properties.KmsMasterKeyId, `${id} must stay unencrypted`).toBeUndefined();
    }
  });
});

describe('fitness: cost controls - the breaker validates before engaging (#14)', () => {
  afterEach(() => vi.restoreAllMocks());

  // GUARD 2a. The whole point: a genuine Budgets notification for this account still engages.
  // If this fails, the money backstop is inert - which is the failure mode nobody notices.
  it('engages on a genuine Budgets notification for this account', async () => {
    const doc = fakeDoc();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const outcome = await handleBudgetEvent(doc, { killSwitch, expected }, snsEvent());
    expect(outcome.engaged).toBe(true);
    expect(doc.puts).toHaveLength(1);
  });

  // GUARD 2b. Receipt used to MEAN "over budget" - the handler took no argument at all. Anything
  // that reached the function engaged the kill-switch.
  it('does NOT engage on a message that is not a Budgets notification', async () => {
    const doc = fakeDoc();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const outcome = await handleBudgetEvent(doc, { killSwitch, expected }, snsEvent({ message: 'hello there' }));
    expect(outcome.engaged).toBe(false);
    expect(doc.puts, 'a non-budget message engaged the kill-switch').toHaveLength(0);
  });

  // GUARD 2c. The account check is the half of the defence that survives a topic-policy mistake.
  it('does NOT engage on a Budgets notification for a DIFFERENT account', async () => {
    const doc = fakeDoc();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const outcome = await handleBudgetEvent(doc, { killSwitch, expected }, snsEvent({ message: budgetMessage('999988887777') }));
    expect(outcome.engaged).toBe(false);
    expect(doc.puts).toHaveLength(0);
  });

  // GUARD 2d. Shape checks: wrong topic, wrong event source, empty/garbage payloads.
  it.each([
    ['a different topic', snsEvent({ topicArn: 'arn:aws:sns:eu-west-1:123456789012:SomeOtherTopic' })],
    ['a non-SNS event source', snsEvent({ eventSource: 'aws:s3' })],
    ['no Records at all', {}],
    ['an empty Records array', { Records: [] }],
    ['null', null],
    ['a bare string', 'over budget'],
  ])('does NOT engage on %s', async (_label, event) => {
    const doc = fakeDoc();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const outcome = await handleBudgetEvent(doc, { killSwitch, expected }, event);
    expect(outcome.engaged).toBe(false);
    expect(doc.puts).toHaveLength(0);
  });

  // GUARD 2e. Fail SAFE, not fail OPEN: an unidentifiable message must be logged, not swallowed,
  // or the inert backstop leaves no trace to debug.
  it('logs a reason when it declines to engage', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = identifyBudgetNotification(snsEvent({ message: 'hello there' }), expected);
    expect(result.ok).toBe(false);
    await handleBudgetEvent(fakeDoc(), { killSwitch, expected }, snsEvent({ message: 'hello there' }));
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).toContain('not-engaged');
  });

  // GUARD 2f. Misconfiguration (no expected account/topic wired in) must NOT degrade to
  // "engage on anything" - that is exactly the behaviour being removed.
  it('does NOT engage when the expected account/topic is not configured', async () => {
    const doc = fakeDoc();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const bad of [{ topicArn: TOPIC_ARN, accountId: '' }, { topicArn: '', accountId: ACCOUNT }]) {
      const outcome = await handleBudgetEvent(doc, { killSwitch, expected: bad }, snsEvent());
      expect(outcome.engaged).toBe(false);
    }
    expect(doc.puts).toHaveLength(0);
  });
});

describe('fitness: cost controls - engaging the kill-switch is not silent (#14)', () => {
  // GUARD 3a. The breaker must actually emit the token the metric filter greps for. Compile-time
  // coupling (both sides import the same constant) plus this runtime assertion.
  it('the breaker logs the engage token the alarm greps for', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await handleBudgetEvent(fakeDoc(), { killSwitch, expected }, snsEvent());
    expect(JSON.stringify(warn.mock.calls)).toContain(KILL_SWITCH_ENGAGED_LOG_EVENT);
    vi.restoreAllMocks();
  });

  // GUARD 3b. The existing circuit-breaker alarm only fires when the breaker ERRORS. A clean
  // engage - the system going completely dark - used to notify nobody at all.
  it('an engage raises an ops alarm wired to SNS', () => {
    const filters = retrievalT.findResources('AWS::Logs::MetricFilter');
    const engageFilters = Object.entries(filters).filter(([, f]) =>
      JSON.stringify((f.Properties as { FilterPattern?: unknown }).FilterPattern).includes(KILL_SWITCH_ENGAGED_LOG_EVENT));
    expect(engageFilters, 'no metric filter watches for a kill-switch engage').toHaveLength(1);
    const metricName = (engageFilters[0][1].Properties as { MetricTransformations: { MetricName: string }[] })
      .MetricTransformations[0].MetricName;

    const alarms = retrievalT.findResources('AWS::CloudWatch::Alarm');
    const engageAlarms = Object.entries(alarms).filter(([, a]) =>
      (a.Properties as { MetricName?: string }).MetricName === metricName);
    expect(engageAlarms, 'the engage metric has no alarm').toHaveLength(1);
    const actions = (engageAlarms[0][1].Properties as { AlarmActions?: unknown[] }).AlarmActions;
    expect(actions && actions.length > 0, 'the engage alarm notifies nobody').toBe(true);
  });

  // GUARD 3c. The ops topic stays OPTIONAL: the legacy RagStack does not have one, and must still
  // synthesize. (A required prop here would break `cdk synth` for the legacy stack entirely.)
  it('the legacy RagStack still synthesizes without an ops topic', () => {
    expect(() => Template.fromStack(
      buildApp().node.findChild('RagStack') as never,
    )).not.toThrow();
  });
});

describe('fitness: cost controls - the day-one daily cap (#14)', () => {
  // GUARD 4. 2000 was calibrated for flat MANAGED pricing; the path is now token-metered on a more
  // expensive model. Both the code default and the checked-in production contract must carry the
  // conservative number, or a deploy silently restores the old ceiling.
  it('DEFAULT_DAILY_CAP is the conservative day-one value', () => {
    expect(DEFAULT_DAILY_CAP).toBe(10);
  });

  it('the checked-in production deployment contract agrees with the code default', () => {
    const config = JSON.parse(readFileSync(new URL('../../deployment/production.json', import.meta.url), 'utf8'));
    expect(config.context.dailyCap).toBe(DEFAULT_DAILY_CAP);
  });
});
