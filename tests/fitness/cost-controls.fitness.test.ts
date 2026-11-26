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
import { BREAKER_UNRECOGNISED_LOG_EVENT, DEFAULT_DAILY_CAP, DEFAULT_MONTHLY_BUDGET_USD, KILL_SWITCH_ENGAGED_LOG_EVENT } from '../../infra/config.js';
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

  // GUARD 3d (D-97). A message the breaker cannot parse returns success, so the errors alarm stays
  // OK and the kill-switch silently never trips. It logs BREAKER_UNRECOGNISED_LOG_EVENT, and a
  // metric filter plus an alarm to OpsAlerts must watch for it.
  it('an unrecognised Budgets message raises an ops alarm wired to SNS', () => {
    const filters = Object.values(retrievalT.findResources('AWS::Logs::MetricFilter')).filter((f) =>
      JSON.stringify((f.Properties as { FilterPattern?: unknown }).FilterPattern).includes(BREAKER_UNRECOGNISED_LOG_EVENT));
    expect(filters, 'no metric filter watches for an unrecognised Budgets message').toHaveLength(1);
    const metricName = (filters[0].Properties as { MetricTransformations: { MetricName: string }[] })
      .MetricTransformations[0].MetricName;
    const alarms = Object.values(retrievalT.findResources('AWS::CloudWatch::Alarm')).filter((a) =>
      (a.Properties as { MetricName?: string }).MetricName === metricName);
    expect(alarms, 'the unrecognised-message metric has no alarm').toHaveLength(1);
    const actions = (alarms[0].Properties as { AlarmActions?: unknown[] }).AlarmActions;
    expect(actions && actions.length > 0, 'the unrecognised-message alarm notifies nobody').toBe(true);
  });
});

describe('fitness: cost controls - the day-one daily cap (#14)', () => {
  // GUARD 4. 2000 was calibrated for flat MANAGED pricing; the path is now token-metered on a more
  // expensive model. Both the code default and the checked-in production contract must carry the
  // conservative number, or a deploy silently restores the old ceiling.
  // D-177 (ADR-0007 amendment 2026-11-26): the owner set the default, which only dev deploys use
  // (production must set dailyCap in deployment/production.json), to the dev value of 40.
  it('DEFAULT_DAILY_CAP is the dev value, 40 (D-177)', () => {
    expect(DEFAULT_DAILY_CAP).toBe(40);
  });

  // D-147: the owner set the production cap from the expected users (25 × 5 = 125, 2026-11-25), so
  // production no longer equals the code default. The guard now pins what keeps that safe: the monthly
  // budget, whose 100 % ACTUAL trips the kill switch, must cover a month at the cap, or the kill switch
  // stops answers before the cap is reached. The rule is DEPLOYER.md's: dailyCap × 30 × 0.07, rounded up.
  it('the checked-in production cap is covered by its monthly budget (D-147)', () => {
    const config = JSON.parse(readFileSync(new URL('../../deployment/production.json', import.meta.url), 'utf8'));
    const { dailyCap, monthlyBudgetUsd } = config.context;
    expect(Number.isInteger(dailyCap) && dailyCap > 0).toBe(true);
    // DEFAULT_MONTHLY_BUDGET_USD is the construct's default when the key is absent.
    expect(monthlyBudgetUsd ?? DEFAULT_MONTHLY_BUDGET_USD).toBeGreaterThanOrEqual(Math.ceil(dailyCap * 30 * 0.07));
  });

  // D-178: the same rule for the defaults a dev deploy uses (cap 40, D-177).
  it('the default monthly budget covers a month at the default cap (D-178)', () => {
    expect(DEFAULT_MONTHLY_BUDGET_USD).toBe(84);
    // Whole-number form of × 0.07: 40 * 30 * 0.07 is 84.00000000000001 in floating point.
    expect(DEFAULT_MONTHLY_BUDGET_USD).toBeGreaterThanOrEqual(Math.ceil((DEFAULT_DAILY_CAP * 30 * 7) / 100));
  });
});

// D-84 (ticket 04): the monthly tag-scoped budget owns the automatic stop; the daily budget only
// alerts; Cost Anomaly Detection watches the project tag (management account) or AWS services.
type Resource = { Properties?: Record<string, unknown> };
type BudgetNotification = {
  Notification: { NotificationType: string; ComparisonOperator: string; Threshold: number; ThresholdType: string };
  Subscribers: { SubscriptionType: string; Address: unknown }[];
};
type BudgetProps = {
  Budget: { TimeUnit: string; BudgetLimit: { Amount: number }; CostFilters?: { TagKeyValue?: string[] } };
  NotificationsWithSubscribers?: BudgetNotification[];
};

function budget(timeUnit: 'DAILY' | 'MONTHLY', t: Template = retrievalT): BudgetProps {
  const all = Object.values(t.findResources('AWS::Budgets::Budget')).map((r) => (r as Resource).Properties as BudgetProps);
  const matches = all.filter((b) => b.Budget.TimeUnit === timeUnit);
  expect(matches, `expected exactly one ${timeUnit} budget`).toHaveLength(1);
  return matches[0];
}

// The logical id of the topic the circuit-breaker Lambda subscribes to.
function breakerTopicId(): string {
  const subs = Object.values(retrievalT.findResources('AWS::SNS::Subscription'))
    .filter((s) => (s as Resource).Properties?.Protocol === 'lambda')
    .map((s) => (s as Resource).Properties?.TopicArn as { Ref?: string });
  const budgetTopic = subs.find((arn) => arn.Ref?.includes('BudgetAlarmTopic'));
  expect(budgetTopic, 'no Lambda subscription on the Budgets topic').toBeTruthy();
  return budgetTopic?.Ref as string;
}

const isBreakerTopic = (address: unknown): boolean => JSON.stringify(address) === JSON.stringify({ Ref: breakerTopicId() });
const isOpsTopic = (address: unknown): boolean => JSON.stringify(address).includes('OpsAlerts');

describe('fitness: cost controls - the monthly budget owns the automatic stop (D-84)', () => {
  it('a monthly budget scoped to the project cost-allocation tag exists, default 84 USD (D-178)', () => {
    const monthly = budget('MONTHLY');
    expect(monthly.Budget.CostFilters?.TagKeyValue).toEqual(['user:project$rag-system']);
    expect(monthly.Budget.BudgetLimit.Amount).toBe(84);
  });

  it('carries exactly 4 notifications: ACTUAL 50/80/100 and FORECASTED 100', () => {
    const shapes = (budget('MONTHLY').NotificationsWithSubscribers ?? [])
      .map((n) => `${n.Notification.NotificationType}:${n.Notification.Threshold}:${n.Notification.ThresholdType}`)
      .sort();
    expect(shapes).toEqual(['ACTUAL:100:PERCENTAGE', 'ACTUAL:50:PERCENTAGE', 'ACTUAL:80:PERCENTAGE', 'FORECASTED:100:PERCENTAGE']);
  });

  // A Budgets notification takes 1 SNS subscriber, so ACTUAL 100% goes to the breaker topic; the
  // ops topic hears about the trip through the KillSwitchEngaged alarm (guard 3b).
  it('ACTUAL 100% trips the circuit breaker; the 3 early warnings go to OpsAlerts', () => {
    for (const n of budget('MONTHLY').NotificationsWithSubscribers ?? []) {
      const addresses = n.Subscribers.map((s) => s.Address);
      if (n.Notification.NotificationType === 'ACTUAL' && n.Notification.Threshold === 100) {
        expect(addresses.some(isBreakerTopic), 'monthly ACTUAL 100% does not reach the breaker').toBe(true);
      } else {
        expect(addresses.every(isOpsTopic), `${n.Notification.NotificationType} ${n.Notification.Threshold}% must go to OpsAlerts only`).toBe(true);
      }
    }
  });

  it('the daily budget is alert-only: tag-scoped, default 20 USD, never wired to the breaker', () => {
    const daily = budget('DAILY');
    expect(daily.Budget.CostFilters?.TagKeyValue).toEqual(['user:project$rag-system']);
    expect(daily.Budget.BudgetLimit.Amount).toBe(20);
    const addresses = (daily.NotificationsWithSubscribers ?? []).flatMap((n) => n.Subscribers.map((s) => s.Address));
    expect(addresses.length).toBeGreaterThan(0);
    expect(addresses.some(isBreakerTopic), 'the daily budget must not trip the breaker').toBe(false);
    expect(addresses.every(isOpsTopic)).toBe(true);
  });

  it('both budget amounts are CDK context (dailyBudgetUsd, monthlyBudgetUsd)', () => {
    const tuned = new App({ context: { dailyBudgetUsd: '15', monthlyBudgetUsd: '120' } });
    const t = Template.fromStack(buildRetrievalStack(tuned, buildIngestionStack(tuned, false), false));
    expect(budget('DAILY', t).Budget.BudgetLimit.Amount).toBe(15);
    expect(budget('MONTHLY', t).Budget.BudgetLimit.Amount).toBe(120);
  });
});

describe('fitness: cost controls - Cost Anomaly Detection (D-84)', () => {
  function synth(context: Record<string, string>): { retrieval: Template; ingestion: Template } {
    const a = new App({ context });
    const ing = buildIngestionStack(a, false);
    const ret = buildRetrievalStack(a, ing, false);
    return { retrieval: Template.fromStack(ret), ingestion: Template.fromStack(ing) };
  }

  // AWS: tag monitors "can only be created in the management account"; a member account gets the
  // AWS-services monitor. The default is a member account.
  it('member account (default): one AWS-services monitor', () => {
    retrievalT.resourceCountIs('AWS::CE::AnomalyMonitor', 1);
    retrievalT.hasResourceProperties('AWS::CE::AnomalyMonitor', { MonitorType: 'DIMENSIONAL', MonitorDimension: 'SERVICE' });
  });

  it('management account: one customer-managed monitor on the project tag', () => {
    const { retrieval } = synth({ organizationManagementAccount: 'true' });
    retrieval.resourceCountIs('AWS::CE::AnomalyMonitor', 1);
    const monitor = Object.values(retrieval.findResources('AWS::CE::AnomalyMonitor'))[0] as Resource;
    expect(monitor.Properties?.MonitorType).toBe('CUSTOM');
    expect(monitor.Properties?.MonitorDimension).toBeUndefined();
    expect(JSON.parse(monitor.Properties?.MonitorSpecification as string)).toEqual({ Tags: { Key: 'project', Values: ['rag-system'] } });
  });

  it('the subscription alerts OpsAlerts immediately at 10 USD or more through ThresholdExpression', () => {
    const subs = Object.values(retrievalT.findResources('AWS::CE::AnomalySubscription')) as Resource[];
    expect(subs).toHaveLength(1);
    const p = subs[0].Properties ?? {};
    expect(p.Frequency).toBe('IMMEDIATE');
    expect(p.Threshold, 'Threshold is deprecated; use ThresholdExpression').toBeUndefined();
    expect(JSON.parse(p.ThresholdExpression as string)).toEqual({
      Dimensions: { Key: 'ANOMALY_TOTAL_IMPACT_ABSOLUTE', MatchOptions: ['GREATER_THAN_OR_EQUAL'], Values: ['10'] },
    });
    const subscribers = p.Subscribers as { Type: string; Address: unknown }[];
    expect(subscribers).toHaveLength(1);
    expect(subscribers[0].Type).toBe('SNS');
    expect(isOpsTopic(subscribers[0].Address)).toBe(true);
  });

  // Budgets and Cost Anomaly Detection publish to OpsAlerts only when its policy lets them, and an
  // encrypted topic drops their messages silently (same rule as guard 1c).
  it('the OpsAlerts topic lets budgets and costalerts publish for this account only, and stays unencrypted', () => {
    const { ingestion } = synth({});
    const statements = Object.values(ingestion.findResources('AWS::SNS::TopicPolicy')).flatMap((p) =>
      ((p as Resource).Properties?.PolicyDocument as { Statement: Record<string, unknown>[] }).Statement);
    for (const service of ['budgets.amazonaws.com', 'costalerts.amazonaws.com']) {
      const s = statements.filter((st) => JSON.stringify(st.Principal).includes(service));
      expect(s, `no ${service} publish statement on OpsAlerts`).toHaveLength(1);
      const conditions = s[0].Condition as Record<string, Record<string, unknown>>;
      expect(conditions.StringEquals['aws:SourceAccount']).toEqual({ Ref: 'AWS::AccountId' });
    }
    const ops = Object.entries(ingestion.findResources('AWS::SNS::Topic')).filter(([id]) => id.includes('OpsAlerts'));
    expect(ops).toHaveLength(1);
    expect((ops[0][1] as Resource).Properties?.KmsMasterKeyId).toBeUndefined();
  });

  it('anomalyMonitorArn subscribes OpsAlerts to an existing monitor and creates none (D-84 amendment)', () => {
    const arn = 'arn:aws:ce::123456789012:anomalymonitor/existing';
    const { retrieval } = synth({ anomalyMonitorArn: arn });
    retrieval.resourceCountIs('AWS::CE::AnomalyMonitor', 0);
    retrieval.hasResourceProperties('AWS::CE::AnomalySubscription', { MonitorArnList: [arn] });
  });

  it('organizationManagementAccount accepts only true or false', () => {
    expect(() => synth({ organizationManagementAccount: 'yes' })).toThrow(/true or false/);
  });
});
