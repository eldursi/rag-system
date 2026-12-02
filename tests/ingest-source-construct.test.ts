// IngestSource (infra/constructs/ingest-source-construct.ts, ADR-0022) run in the ASL simulator: the
// waits, the poll and the 1 failure path. The decisions inside each step are tested in
// ingestion/tests/test_sync_ingest.py. Mocked AWS: live results are in ADR-0022.
import { describe, it, expect } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { Table, AttributeType } from 'aws-cdk-lib/aws-dynamodb';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { IngestSource } from '../infra/constructs/ingest-source-construct.js';
import syncProtocol from '../contracts/sync-protocol.contract.json' with { type: 'json' };
import { definitions, simulate, TaskFailure, type AslDefinition, type TaskCall } from './support/asl-simulator.js';
import { testApp } from './support/test-app.js';

const REQUEST = syncProtocol.ingestionRequest.example;
const stack = new Stack(testApp(), 'IngestSourceTest', { env: { account: '111111111111', region: 'eu-west-1' } });
new IngestSource(stack, 'IngestSource', {
  knowledgeBaseId: 'KB12345678',
  opsTopic: new Topic(stack, 'Ops'),
  controlTable: new Table(stack, 'Control', { partitionKey: { name: 'pk', type: AttributeType.STRING } }),
  sources: [{ name: 'gitlab', dataSourceId: 'DS-gitlab' }, { name: 'confluence', dataSourceId: 'DS-confluence' }],
});
const template = Template.fromStack(stack);
const DEF = Object.values(definitions(template))[0]! as AslDefinition;

type Answer = (call: TaskCall) => unknown;
/** A clean run: the KB is free, the job ends after `polls` running reads. `override` answers first. */
function aws(override: Answer = () => undefined, polls = 0): Answer {
  let reads = 0;
  return (call) => {
    const answer = override(call);
    if (answer !== undefined) return answer;
    if (call.state === 'PrepareIngestion') return { source: 'gitlab', dataSourceId: 'DS-gitlab' };
    if (call.state === 'StartOrResumeIngestion') return { jobId: 'job-1' };
    if (call.state === 'GetJob') return { IngestionJob: { IngestionJobId: 'job-1', Status: ++reads <= polls ? 'IN_PROGRESS' : 'COMPLETE', Statistics: { NumberOfDocumentsFailed: 0 } } };
    if (call.state === 'FinaliseIngestion') return { outcome: 'committed' };
    return {};
  };
}
const run = (answer: Answer = aws()) => simulate(DEF, answer, { input: { request: REQUEST } });
const states = (r: { calls: TaskCall[] }) => r.calls.map((c) => c.state);
const input = (r: { calls: TaskCall[] }, state: string) => r.calls.find((c) => c.state === state)?.input;

describe('IngestSource: 11 states', () => {
  it('has exactly the states of ADR-0022', () => {
    expect(Object.keys(DEF.States).sort()).toEqual([
      'Done', 'Failed', 'FinaliseIngestion', 'GetJob', 'JobEnded?', 'Notify', 'PrepareIngestion', 'StartOrResumeIngestion', 'Started?', 'WaitCapacity', 'WaitJob',
    ].sort());
  });

  it('the clean path: Begin, StartJob, poll until the job ends, Finish', () => {
    const r = run(aws(undefined, 2));
    expect(r).toMatchObject({ status: 'SUCCEEDED', end: { state: 'Done' } });
    expect(states(r)).toEqual(['PrepareIngestion', 'StartOrResumeIngestion', 'GetJob', 'GetJob', 'GetJob', 'FinaliseIngestion']);
    expect(input(r, 'PrepareIngestion')).toEqual({ action: 'prepareIngestion', run: 'exec-1', request: REQUEST });
    expect(input(r, 'StartOrResumeIngestion')).toEqual({ action: 'startOrResumeIngestion', run: 'exec-1', source: 'gitlab' });
    expect(input(r, 'GetJob')).toEqual({ KnowledgeBaseId: 'KB12345678', DataSourceId: 'DS-gitlab', IngestionJobId: 'job-1' });
    expect(input(r, 'FinaliseIngestion')).toEqual({ action: 'finaliseIngestion', run: 'exec-1', request: REQUEST,
      job: { IngestionJobId: 'job-1', Status: 'COMPLETE', Statistics: { NumberOfDocumentsFailed: 0 } } });
  });

  it.each(['FAILED', 'STOPPED'])('a %s job also goes to Finish, which releases and decides', (status) => {
    const r = run(aws(({ state }) => (state === 'GetJob' ? { IngestionJob: { IngestionJobId: 'job-1', Status: status } } : undefined)));
    expect(states(r).slice(-1)).toEqual(['FinaliseIngestion']);
  });

  it('a busy KB waits 300 s and asks again, with no email', () => {
    let busy = 2;
    const r = run(aws(({ state }) => (state === 'StartOrResumeIngestion' && busy-- > 0 ? { busy: true } : undefined)));
    expect(r.status).toBe('SUCCEEDED');
    expect(states(r).filter((s) => s === 'StartOrResumeIngestion')).toHaveLength(3);
    expect(r.visited.filter((s) => s === 'WaitCapacity')).toHaveLength(2);
    expect(DEF.States.WaitCapacity!.Seconds).toBe(300);
    expect(states(r)).not.toContain('Notify');
  });

  it('a step whose answer was lost (timeout) is retried: every step is idempotent', () => {
    for (const step of ['PrepareIngestion', 'StartOrResumeIngestion', 'FinaliseIngestion']) {
      let lost = 1;
      const r = run(aws(({ state }) => { if (state === step && lost-- > 0) throw new TaskFailure('States.Timeout'); }));
      expect(r.status, step).toBe('SUCCEEDED');
      expect(states(r).filter((s) => s === step), step).toHaveLength(2);
    }
  });

  it('a transient read error reads again; no email', () => {
    let errors = 6; // past GET_JOB_RETRY's 4 retries
    const r = run(aws(({ state }) => { if (state === 'GetJob' && errors-- > 0) throw new TaskFailure('BedrockAgent.InternalServerException'); }));
    expect(r.status).toBe('SUCCEEDED');
  });

  it.each([
    ['PrepareIngestion', 'RequestRejected'], ['PrepareIngestion', 'LockLost'], ['StartOrResumeIngestion', 'StartRefused'],
    ['GetJob', 'BedrockAgent.AccessDeniedException'], ['FinaliseIngestion', 'IngestionJobFailed'], ['FinaliseIngestion', 'HeartbeatFailed'],
  ])('%s fails with %s: no retry, 1 email naming it, Failed', (step, error) => {
    const r = run(aws(({ state }) => { if (state === step) throw new TaskFailure(error); }));
    expect(r).toMatchObject({ status: 'FAILED', end: { state: 'Failed' } });
    expect(states(r).filter((s) => s === step)).toHaveLength(1);
    expect(input(r, 'Notify')).toMatchObject({ Subject: 'RAG sync: ingest failed', Message: { source: 'gitlab', error } });
  });

  it('the workflow itself never touches the lock: only sync_ingest steps do', () => {
    // payloadResponseOnly: the Parameters are the payload, so a sync_ingest step carries `action`.
    const lambdaTasks = Object.entries(DEF.States).filter(([, s]) => s.Type === 'Task' && (s.Parameters as { action?: string } | undefined)?.action);
    expect(lambdaTasks.map(([n]) => n).sort()).toEqual(['FinaliseIngestion', 'PrepareIngestion', 'StartOrResumeIngestion']);
  });
});

describe('IngestSource: resources (synth)', () => {
  it('is a standard queue with a DLQ after 5 receives, and 1 message per consumer call; no event rule', () => {
    template.hasResourceProperties('AWS::SQS::Queue', {
      VisibilityTimeout: 180, MessageRetentionPeriod: 1_209_600,
      RedrivePolicy: { deadLetterTargetArn: Match.anyValue(), maxReceiveCount: 5 },
    });
    template.resourcePropertiesCountIs('AWS::SQS::Queue', { FifoQueue: true }, 0);
    template.resourceCountIs('AWS::Events::Rule', 0);
    template.hasResourceProperties('AWS::Lambda::EventSourceMapping', { BatchSize: 1 });
    template.hasResourceProperties('AWS::Lambda::Function', { Handler: 'sync_consumer.handler.lambda_handler', Timeout: 30 });
  });

  it('sync_ingest may touch only the configured sources\' lock and last complete sync, and only the sync metric namespace', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'sync_ingest.handler.lambda_handler',
      Environment: { Variables: Match.objectLike({ DATA_SOURCES: JSON.stringify({ gitlab: 'DS-gitlab', confluence: 'DS-confluence' }) }) },
    });
    const statements = Object.values(template.findResources('AWS::IAM::Policy'))
      .flatMap((p) => p.Properties.PolicyDocument.Statement as { Action: string | string[]; Condition?: Record<string, Record<string, unknown>> }[]);
    const dynamo = statements.filter((st) => [st.Action].flat().includes('dynamodb:PutItem'));
    expect(dynamo).toHaveLength(1);
    expect(dynamo[0]!.Condition!['ForAllValues:StringEquals']).toEqual({ 'dynamodb:LeadingKeys': ['lock#gitlab', 'source#gitlab', 'lock#confluence', 'source#confluence'] });
    const metric = statements.filter((st) => [st.Action].flat().includes('cloudwatch:PutMetricData'));
    expect(metric).toEqual([expect.objectContaining({ Condition: { StringEquals: { 'cloudwatch:namespace': 'RagIngestion/Sync' } } })]);
  });

  it('alarms on the DLQ', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', { MetricName: 'ApproximateNumberOfMessagesVisible', Threshold: 1 });
  });
});
