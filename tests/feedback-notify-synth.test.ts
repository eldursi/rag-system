// Ticket 71: the feedback notifier as synthesised. The stream on FeedbackTable, the event source
// mapping settings, least-privilege IAM, the topic ARN in the env, the errors alarm, and nothing new
// on the query Lambda.
import { describe, expect, it } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';

// The existing ops-topic export: the notifier reuses it, so IngestionStack gains no new export.
const OPS_TOPIC = { 'Fn::ImportValue': 'RagIngestionStack:ExportsOutputRefOpsAlertsB39E82AA7157E178' };
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../infra/retrieval-stack.js';

function retrieval(): Template {
  const app = new App({ context: { gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG', opsAlertEmail: 'ops@example.test' } });
  const ingestion = buildIngestionStack(app, false);
  return Template.fromStack(buildRetrievalStack(app, ingestion, false));
}

const t = retrieval();
const resources = (type: string) => t.findResources(type);
const logicalId = (type: string, prefix: string): string => {
  const ids = Object.keys(resources(type)).filter((id) => id.startsWith(prefix));
  expect(ids, `${type} ${prefix}*`).toHaveLength(1);
  return ids[0]!;
};
const notifyFnId = () => logicalId('AWS::Lambda::Function', 'FeedbackNotifyFn');
const statementsOf = (fnId: string): any[] => {
  const fn = resources('AWS::Lambda::Function')[fnId]!;
  const roleId = fn.Properties.Role['Fn::GetAtt'][0];
  return Object.values(resources('AWS::IAM::Policy'))
    .filter((p: any) => p.Properties.Roles.some((r: any) => r.Ref === roleId))
    .flatMap((p: any) => p.Properties.PolicyDocument.Statement);
};

describe('feedback notifier (ticket 71)', () => {
  it('FeedbackTable has a NEW_AND_OLD_IMAGES stream', () => {
    const table = resources('AWS::DynamoDB::Table')[logicalId('AWS::DynamoDB::Table', 'FeedbackTable')]!;
    expect(table.Properties.StreamSpecification).toEqual({ StreamViewType: 'NEW_AND_OLD_IMAGES' });
  });

  it('the mapping filters verdict = down, batch 25, window 300 s, 2 retries, LATEST, a failure destination', () => {
    t.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
      FunctionName: { Ref: notifyFnId() },
      EventSourceArn: { 'Fn::GetAtt': [logicalId('AWS::DynamoDB::Table', 'FeedbackTable'), 'StreamArn'] },
      BatchSize: 25,
      MaximumBatchingWindowInSeconds: 300,
      MaximumRetryAttempts: 2,
      StartingPosition: 'LATEST',
      DestinationConfig: { OnFailure: { Destination: { 'Fn::GetAtt': [logicalId('AWS::SQS::Queue', 'FeedbackNotifyFailureQueue'), 'Arn'] } } },
      FilterCriteria: { Filters: [{ Pattern: JSON.stringify({ dynamodb: { NewImage: { verdict: { S: ['down'] } } } }) }] },
    });
  });

  it('the topic ARN, the cap table and the default cap of 25 reach the Lambda', () => {
    const env = resources('AWS::Lambda::Function')[notifyFnId()]!.Properties.Environment.Variables;
    expect(env.OPS_TOPIC_ARN).toEqual(OPS_TOPIC);
    expect(env.CAP_TABLE_NAME).toEqual({ Ref: logicalId('AWS::DynamoDB::Table', 'CostTable') });
    expect(env.FEEDBACK_NOTIFY_DAILY_MAX).toBe('25');
    expect(env.KNOWLEDGE_BASE_ID).toBeUndefined();
  });

  it('the role publishes only to the ops topic and writes only notify-cap# items', () => {
    const statements = statementsOf(notifyFnId());
    const publish = statements.filter((s) => [s.Action].flat().includes('sns:Publish'));
    expect(publish).toHaveLength(1);
    expect(publish[0].Resource).toEqual(OPS_TOPIC);
    const writes = statements.filter((s) => [s.Action].flat().some((a: string) => /^dynamodb:(Put|Update|Delete|BatchWrite)/.test(a)));
    expect(writes).toEqual([{
      Action: 'dynamodb:UpdateItem',
      Effect: 'Allow',
      Resource: { 'Fn::GetAtt': [logicalId('AWS::DynamoDB::Table', 'CostTable'), 'Arn'] },
      Condition: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['notify-cap#*'] } },
    }]);
  });

  it('FeedbackNotifyErrorsAlarm watches the notifier errors and notifies the ops topic', () => {
    const alarm = resources('AWS::CloudWatch::Alarm')[logicalId('AWS::CloudWatch::Alarm', 'FeedbackNotifyErrorsAlarm')]!;
    expect(alarm.Properties).toMatchObject({
      MetricName: 'Errors', Threshold: 1, Period: 300, Dimensions: [{ Name: 'FunctionName', Value: { Ref: notifyFnId() } }],
    });
    expect(alarm.Properties.AlarmActions).toEqual([OPS_TOPIC]);
  });

  it('the query Lambda gains no sns:Publish', () => {
    const queryFn = Object.entries(resources('AWS::Lambda::Function'))
      .find(([, f]: any) => f.Properties.Environment?.Variables?.KNOWLEDGE_BASE_ID !== undefined)!;
    expect(statementsOf(queryFn[0]).some((s) => [s.Action].flat().includes('sns:Publish'))).toBe(false);
  });
});
