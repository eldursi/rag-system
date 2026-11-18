// Fitness test file: locks the observability guarantees (D-76) - every Lambda/state-machine
// log group has bounded retention (never-expire is a cost leak) and the operational failure signals
// (API 5xx, Query Lambda health, exporter errors, sync failures) alarm to the shared ops-alerts SNS
// topic. The legacy RagStack is deliberately kept alarm-free (it is retired at cutover).
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';
import { RagStack } from '../../infra/app.js';
import { AUDIT_DELIVERY_FAILED } from '../../src/adapters/serving/lambda-handler.js';

describe('fitness: observability - alarms + log retention (D-76)', () => {
  const app = new App();
  const ingestion = buildIngestionStack(app, false);
  const retrieval = buildRetrievalStack(app, ingestion, false);
  const ingestionT = Template.fromStack(ingestion);
  const retrievalT = Template.fromStack(retrieval);

  // Verifies the serving-side alarms exist AND that no alarm is silent - each must notify SNS, or
  // it is decoration. (The topic itself is the IngestionStack-owned shared ops topic.)
  it('RetrievalStack alarms API 5xx + Query Lambda health, every alarm wired to SNS', () => {
    retrievalT.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmDescription: Match.stringLikeRegexp('5xx'),
    });
    const alarms = retrievalT.findResources('AWS::CloudWatch::Alarm');
    // API 5xx + Query Lambda errors/throttles/duration (4) + circuit-breaker errors (1).
    expect(Object.keys(alarms).length).toBeGreaterThanOrEqual(5);
    for (const [id, a] of Object.entries(alarms)) {
      const actions = (a.Properties as { AlarmActions?: unknown[] }).AlarmActions;
      expect(actions && actions.length > 0, `alarm ${id} has no SNS action`).toBe(true);
    }
  });

  // Verifies each exporter's errors are alarmed (a failed export stops indexing; the alarm watches
  // the Lambda `Errors` metric, not DLQ depth, D-87), and that IngestionStack owns exactly ONE
  // topic - the shared ops topic, no second cost topic.
  it("alarms every exporter's errors and owns the single ops topic", () => {
    ingestionT.resourceCountIs('AWS::SNS::Topic', 1);
    const alarms = ingestionT.findResources('AWS::CloudWatch::Alarm');
    expect(Object.keys(alarms).length).toBeGreaterThanOrEqual(3); // gitlab + confluence export errors + KB ingestion failures
  });

  it('subscribes the configured operator email to the shared ops topic', () => {
    const configured = Template.fromStack(buildIngestionStack(
      new App({ context: { opsAlertEmail: 'hiba@example.com' } }), false,
    ));
    configured.hasResourceProperties('AWS::SNS::Subscription', {
      Protocol: 'email',
      Endpoint: 'hiba@example.com',
    });
  });

  // Verifies the retention sweep: no explicit log group is left never-expire in either new stack.
  it('every explicit log group carries bounded retention in the new stacks', () => {
    for (const t of [ingestionT, retrievalT]) {
      const groups = t.findResources('AWS::Logs::LogGroup');
      expect(Object.keys(groups).length).toBeGreaterThan(0);
      for (const [id, g] of Object.entries(groups)) {
        const days = (g.Properties as { RetentionInDays?: number }).RetentionInDays;
        expect(Boolean(days), `log group ${id} has never-expire retention`).toBe(true);
      }
    }
  });

  // Verifies EVERY Lambda in the target serving stack routes to an explicit log group (not just
  // that some explicit groups exist) - so a Lambda added without one, which would default to a
  // never-expire group, fails here (the resource-level check alone let framework Lambdas
  // slip). Scoped to RetrievalStack: its Lambdas are all first-party; IngestionStack/RagStack carry
  // CDK-managed BucketDeployment/provider-framework Lambdas whose LoggingConfig we don't set here.
  it('every Lambda in RetrievalStack routes to an explicit (bounded-retention) log group', () => {
    const fns = retrievalT.findResources('AWS::Lambda::Function');
    expect(Object.keys(fns).length).toBeGreaterThan(0);
    for (const [id, fn] of Object.entries(fns)) {
      const logging = (fn.Properties as { LoggingConfig?: { LogGroup?: unknown } }).LoggingConfig;
      expect(Boolean(logging?.LogGroup), `Lambda ${id} has no explicit LogGroup (would never expire)`).toBe(true);
    }
  });

  // Verifies the sync state machine failed-executions alarm appears once the workflow is active.
  it('IngestionStack adds a sync failed-executions alarm when exporters are configured', () => {
    const configured = Template.fromStack(
      buildIngestionStack(new App({ context: { gitlabProjects: 'team/repo-a' } }), false),
    );
    configured.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmDescription: Match.stringLikeRegexp('sync state machine'),
    });
  });

  // Ticket 22 (D-76, GENOPS02-BP01/BP02, GENOPS03-BP02): metrics from the audit record, one
  // dashboard, Bedrock throttle + Refusal-rate + audit-delivery alarms, X-Ray, access logs.
  describe('ticket 22: dashboard, audit metrics, alarms, tracing, access logs', () => {
    const auditGroupId = (): string => {
      const groups = retrievalT.findResources('AWS::Logs::LogGroup', {
        Properties: { LogGroupName: '/rag/audit-retrieval' },
      });
      expect(Object.keys(groups)).toHaveLength(1);
      return Object.keys(groups)[0]!;
    };
    const filtersOn = (logGroupRef: unknown) =>
      Object.values(retrievalT.findResources('AWS::Logs::MetricFilter'))
        .map((f) => f.Properties as { LogGroupName: unknown; FilterPattern: string; MetricTransformations: { MetricName: string; MetricValue: string }[] })
        .filter((p) => JSON.stringify(p.LogGroupName) === JSON.stringify(logGroupRef));

    it('derives latency, Refusal, error, tier and context-usage metrics from the audit record', () => {
      const filters = filtersOn({ Ref: auditGroupId() });
      const metric = (name: string) => filters.find((f) => f.MetricTransformations[0]!.MetricName === name);
      expect(metric('Latency')?.MetricTransformations[0]!.MetricValue).toBe('$.latencyMs');
      expect(metric('ContextUsagePercent')?.MetricTransformations[0]!.MetricValue).toBe('$.contextUsagePercent');
      expect(metric('Refused')?.FilterPattern).toContain('refused');
      expect(metric('Answered')?.FilterPattern).toContain('answered');
      expect(metric('Errors')?.FilterPattern).toContain('error');
      const byTier = metric('QueriesByTier') as unknown as { MetricTransformations: { Dimensions: { Key: string; Value: string }[] }[] };
      expect(byTier.MetricTransformations[0]!.Dimensions).toEqual([{ Key: 'Tier', Value: '$.tier' }]);
    });

    it('counts failed rejected-request audit writes from the query Lambda log', () => {
      const all = Object.values(retrievalT.findResources('AWS::Logs::MetricFilter'))
        .map((f) => f.Properties as { FilterPattern: string; MetricTransformations: { MetricName: string }[] });
      const failed = all.find((f) => f.MetricTransformations[0]!.MetricName === 'AuditDeliveryFailed');
      expect(failed?.FilterPattern).toContain(AUDIT_DELIVERY_FAILED);
    });

    it('builds one dashboard', () => {
      retrievalT.resourceCountIs('AWS::CloudWatch::Dashboard', 1);
    });

    it('alarms on Bedrock throttles, the Refusal rate and audit-delivery failures, all to SNS', () => {
      for (const description of ['Bedrock', 'Refusal rate', 'audit']) {
        retrievalT.hasResourceProperties('AWS::CloudWatch::Alarm', {
          AlarmDescription: Match.stringLikeRegexp(description),
          AlarmActions: Match.anyValue(),
        });
      }
      // All Bedrock runtime throttles, without the ModelId dimension: AWS publishes both and says a
      // dimensioned query undercounts.
      retrievalT.hasResourceProperties('AWS::CloudWatch::Alarm', {
        Namespace: 'AWS/Bedrock',
        MetricName: 'InvocationThrottles',
        Dimensions: Match.absent(),
      });
    });

    // D-94: at a cap of 10 questions a day the 5-per-5-min 5xx alarm rarely fires, so the two
    // error kinds that stop every question page on the first occurrence. `CapReached`: the
    // org-wide allowance is spent and every user gets 429 until 00:00 UTC. `PermanentRetrievalErrors`:
    // a Legacy or revoked model or a wrong KB id makes every question a 502.
    it('alarms on the first cost/over-cap and the first retrieval/permanent audit record (D-94)', () => {
      const filters = filtersOn({ Ref: auditGroupId() });
      for (const [metricName, errorKind] of [['CapReached', 'cost/over-cap'], ['PermanentRetrievalErrors', 'retrieval/permanent']] as const) {
        const filter = filters.find((f) => f.MetricTransformations[0]!.MetricName === metricName);
        expect(filter?.FilterPattern, metricName).toBe(`{ $.errorKind = "${errorKind}" }`);
        retrievalT.hasResourceProperties('AWS::CloudWatch::Alarm', {
          MetricName: metricName,
          Namespace: 'RagSystem/Query',
          Statistic: 'Sum',
          Period: 300,
          Threshold: 1,
          EvaluationPeriods: 1,
          ComparisonOperator: 'GreaterThanOrEqualToThreshold',
          TreatMissingData: 'notBreaching',
          AlarmActions: Match.anyValue(),
          AlarmDescription: Match.stringLikeRegexp(errorKind),
        });
      }
    });

    it('enables X-Ray on the query Lambda and the API stage', () => {
      retrievalT.hasResourceProperties('AWS::Lambda::Function', {
        Environment: { Variables: Match.objectLike({ RETRIEVAL_BACKEND: 's3-vectors' }) },
        TracingConfig: { Mode: 'Active' },
      });
      retrievalT.hasResourceProperties('AWS::ApiGateway::Stage', { TracingEnabled: true });
    });

    it('writes API Gateway access logs to a bounded-retention log group', () => {
      const stages = retrievalT.findResources('AWS::ApiGateway::Stage');
      const stage = Object.values(stages)[0]!.Properties as { AccessLogSetting?: { DestinationArn: { 'Fn::GetAtt': [string, string] } } };
      const groupId = stage.AccessLogSetting!.DestinationArn['Fn::GetAtt'][0];
      const group = retrievalT.findResources('AWS::Logs::LogGroup')[groupId]!;
      expect((group.Properties as { RetentionInDays?: number }).RetentionInDays).toBeGreaterThan(0);
    });
  });

  // Verifies the legacy RagStack stays alarm-free (retired at cutover) and keeps only its single
  // cost/Budgets topic - protecting the decision not to instrument the stack being deleted.
  it('the legacy RagStack has no ops alarms and keeps its single cost topic', () => {
    const ragT = Template.fromStack(new RagStack(new App(), 'RagStack', { env: { region: 'eu-west-1' } }));
    ragT.resourceCountIs('AWS::CloudWatch::Alarm', 0);
    ragT.resourceCountIs('AWS::SNS::Topic', 1);
  });
});
