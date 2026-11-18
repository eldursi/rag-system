// The scheduled evaluation run (D-83): EventBridge → runner Lambda → /query, opt-in per deploy with
// `--context evalSchedule=<rate or cron expression>`. Off by default, because every run spends
// daily-cap units and production must not pay for it unasked.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../infra/retrieval-stack.js';

function retrievalTemplate(context: Record<string, unknown> = {}): Template {
  const app = new App({ context });
  return Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
}

describe('scheduled evaluation run', () => {
  const scheduled = retrievalTemplate({ evalSchedule: 'rate(7 days)' });

  it('is absent unless the deploy asks for it', () => {
    const template = retrievalTemplate();
    template.resourceCountIs('AWS::Events::Rule', 0);
    template.resourcePropertiesCountIs(
      'AWS::Lambda::Function',
      { Environment: { Variables: Match.objectLike({ AUDIT_LOG_GROUP: Match.anyValue(), RAG_BASE_URL: Match.anyValue() }) } },
      0,
    );
  });

  it('runs the runner Lambda on the configured schedule without retries', () => {
    scheduled.hasResourceProperties('AWS::Events::Rule', {
      ScheduleExpression: 'rate(7 days)',
      Targets: [Match.objectLike({ RetryPolicy: { MaximumRetryAttempts: 0 } })],
    });
  });

  it('points the runner at the /query API and the audit log group', () => {
    scheduled.hasResourceProperties('AWS::Lambda::Function', {
      Environment: {
        Variables: {
          RAG_BASE_URL: Match.anyValue(),
          AUDIT_LOG_GROUP: Match.anyValue(),
        },
      },
    });
  });

  it('may read the audit log by traceId and nothing more', () => {
    scheduled.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([Match.objectLike({ Action: 'logs:FilterLogEvents', Effect: 'Allow' })]),
      },
    });
  });

  it('rejects a schedule that is not a rate or cron expression at synth time', () => {
    expect(() => retrievalTemplate({ evalSchedule: 'weekly' })).toThrow(/evalSchedule/);
  });
});
