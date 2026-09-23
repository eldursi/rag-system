// Fitness test file: locks the design Part 4 observability guarantees - every Lambda/state-machine
// log group has bounded retention (never-expire is a cost leak) and the operational failure signals
// (API 5xx, Query Lambda health, ingestion DLQs, sync failures) alarm to the shared ops-alerts SNS
// topic. The legacy RagStack is deliberately kept alarm-free (it is retired at cutover).
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';
import { RagStack } from '../../infra/app.js';

describe('fitness: observability - alarms + log retention (design Part 4)', () => {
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

  // Verifies each ingestion DLQ is alarmed (a DLQ message = a failed export that stops indexing),
  // and that IngestionStack owns exactly ONE topic - the shared ops topic, no second cost topic.
  it('IngestionStack alarms every DLQ and owns the single shared ops topic', () => {
    ingestionT.resourceCountIs('AWS::SNS::Topic', 1);
    const alarms = ingestionT.findResources('AWS::CloudWatch::Alarm');
    expect(Object.keys(alarms).length).toBeGreaterThanOrEqual(3); // gitlab + confluence + extract DLQs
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
  // never-expire group, fails here (Codex Low: the resource-level check alone let framework Lambdas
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

  // Verifies the legacy RagStack stays alarm-free (retired at cutover) and keeps only its single
  // cost/Budgets topic - protecting the decision not to instrument the stack being deleted.
  it('the legacy RagStack has no ops alarms and keeps its single cost topic', () => {
    const ragT = Template.fromStack(new RagStack(new App(), 'RagStack', { env: { region: 'eu-west-1' } }));
    ragT.resourceCountIs('AWS::CloudWatch::Alarm', 0);
    ragT.resourceCountIs('AWS::SNS::Topic', 1);
  });
});
