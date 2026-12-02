// The feedback notifier as synthesized (D-167): the FeedbackTable stream, the event source mapping,
// least-privilege IAM, the ops topic in the env, the errors alarm, and nothing new on the query Lambda.
import { describe, expect, it } from 'vitest';
import { queryLambda, synthStacks } from './support/synth.js';

const { ingestionTemplate, retrievalTemplate: t } = synthStacks(
  { gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG', opsAlertEmail: 'ops@example.test' });

// The notifier reuses the ingestion stack's ops-topic export, read from that stack's outputs.
const opsTopicId = Object.keys(ingestionTemplate.findResources('AWS::SNS::Topic')).find((id) => id.startsWith('OpsAlerts'))!;
const opsTopicExport = Object.values(ingestionTemplate.toJSON().Outputs as Record<string, { Value: unknown; Export?: { Name: string } }>)
  .find((o) => JSON.stringify(o.Value) === JSON.stringify({ Ref: opsTopicId }))!.Export!.Name;
const OPS_TOPIC = { 'Fn::ImportValue': opsTopicExport };
// The notification cap lives in the ingestion stack's system state table (D-268), read through its exports.
const exportOf = (value: unknown) => Object.values(ingestionTemplate.toJSON().Outputs as Record<string, { Value: unknown; Export?: { Name: string } }>)
  .find((o) => JSON.stringify(o.Value) === JSON.stringify(value))!.Export!.Name;
const stateTableId = Object.keys(ingestionTemplate.findResources('AWS::DynamoDB::Table')).find((id) => id.startsWith('FreshnessTable'))!;
const STATE_TABLE_NAME = { 'Fn::ImportValue': exportOf({ Ref: stateTableId }) };
const STATE_TABLE_ARN = { 'Fn::ImportValue': exportOf({ 'Fn::GetAtt': [stateTableId, 'Arn'] }) };
const resources = (type: string) => t.findResources(type);
const logicalId = (type: string, prefix: string): string => {
  const ids = Object.keys(resources(type)).filter((id) => id.startsWith(prefix));
  expect(ids, `${type} ${prefix}*`).toHaveLength(1);
  return ids[0]!;
};
const notifyFnId = () => logicalId('AWS::Lambda::Function', 'FeedbackNotifyFn');
const statementsOf = (fn: any): any[] => {
  const roleId = fn.Properties.Role['Fn::GetAtt'][0];
  return Object.values(resources('AWS::IAM::Policy'))
    .filter((p: any) => p.Properties.Roles.some((r: any) => r.Ref === roleId))
    .flatMap((p: any) => p.Properties.PolicyDocument.Statement);
};

describe('feedback notifier', () => {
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
    expect(env.SYSTEM_STATE_TABLE_NAME).toEqual(STATE_TABLE_NAME);
    expect(env.FEEDBACK_NOTIFY_DAILY_MAX).toBe('25');
    expect(env.CONVERSATION_TABLE_NAME).toBeUndefined();
  });

  it('the role publishes only to the ops topic and writes only notify-cap# items', () => {
    const statements = statementsOf(resources('AWS::Lambda::Function')[notifyFnId()]);
    const publish = statements.filter((s) => [s.Action].flat().includes('sns:Publish'));
    expect(publish).toHaveLength(1);
    expect(publish[0].Resource).toEqual(OPS_TOPIC);
    const writes = statements.filter((s) => [s.Action].flat().some((a: string) => /^dynamodb:(Put|Update|Delete|BatchWrite)/.test(a)));
    expect(writes).toEqual([{
      Action: 'dynamodb:UpdateItem',
      Effect: 'Allow',
      Resource: STATE_TABLE_ARN,
      Condition: { 'ForAllValues:StringLike': { 'dynamodb:LeadingKeys': ['notify-cap#*'] }, Null: { 'dynamodb:LeadingKeys': 'false' } },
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
    expect(statementsOf(queryLambda(t)).some((s) => [s.Action].flat().includes('sns:Publish'))).toBe(false);
  });
});
