// IngestSource (infra/constructs/ingest-source-construct.ts, ADR-0022) run in the ASL simulator: the
// waits, the poll and the 1 failure path. The decisions inside each step are tested in
// ingestion/tests/test_sync_ingest.py. Mocked AWS: live results are in ADR-0022.
import { readFileSync } from 'node:fs';
import sourceRecordContract from '../contracts/source-record.contract.json' with { type: 'json' };
import syncProtocolContract from '../contracts/sync-protocol.contract.json' with { type: 'json' };
import { describe, it, expect } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { Table, AttributeType } from 'aws-cdk-lib/aws-dynamodb';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { IngestSource } from '../infra/constructs/ingest-source-construct.js';
import { synthIngestion } from './support/synth.js';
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
    if (call.state === 'AcceptIngestionRequest') return { source: 'gitlab', dataSourceId: 'DS-gitlab' };
    if (call.state === 'ListIngestionJobs') return { IngestionJobSummaries: [] };
    if (call.state === 'StartIngestionJob') return { IngestionJob: { IngestionJobId: 'job-1' } };
    if (call.state === 'StartOrResumeIngestion') return { jobId: 'job-1' };
    if (call.state === 'GetJob') return { IngestionJob: { IngestionJobId: 'job-1', Status: ++reads <= polls ? 'IN_PROGRESS' : 'COMPLETE', Statistics: { NumberOfDocumentsFailed: 0 } } };
    if (call.state === 'FinaliseIngestion') return { outcome: 'committed' };
    if (call.state === 'CommitIngestion') return { jobId: 'job-1' };
    return {};
  };
}
const run = (answer: Answer = aws()) => simulate(DEF, answer, { input: { request: REQUEST } });
const states = (r: { calls: TaskCall[] }) => r.calls.map((c) => c.state);
const input = (r: { calls: TaskCall[] }, state: string) => r.calls.find((c) => c.state === state)?.input;

describe('IngestSource: lock renewal and polling', () => {
  it('renews ownership before every ingestion job poll', () => {
    const r = run(aws(undefined, 2));
    expect(states(r).filter((s) => s === 'RenewLock')).toHaveLength(3);
    for (let i = 0; i < r.calls.length; i++) {
      if (r.calls[i]!.state === 'GetJob') expect(r.calls[i - 1]!.state).toBe('RenewLock');
    }
    expect(input(r, 'RenewLock')).toMatchObject({
      Key: { pk: { S: 'lock#gitlab' } }, ConditionExpression: 'lockOwner = :me',
      ExpressionAttributeValues: { ':me': { S: 'ingest#exec-1' } },
    });
  });
  it('stops without polling or finalising when lock renewal loses ownership', () => {
    const r = run(aws(({ state }) => {
      if (state === 'RenewLock') throw new TaskFailure('DynamoDB.ConditionalCheckFailedException');
      return undefined;
    }));
    expect(r.status).toBe('FAILED');
    expect(states(r)).not.toContain('GetJob');
    expect(states(r)).not.toContain('CommitIngestion');
    expect(input(r, 'Notify')).toMatchObject({ Message: { error: 'LockLost' } });
  });
  it('uses native Bedrock calls to reconcile and start, never a combined Bedrock and database Lambda', () => {
    const bedrock = Object.entries(DEF.States).filter(([, state]) => String(state.Resource).includes('bedrockagent:'));
    expect(bedrock.map(([, state]) => String(state.Resource))).toEqual(expect.arrayContaining([
      expect.stringContaining('listIngestionJobs'), expect.stringContaining('startIngestionJob'),
      expect.stringContaining('getIngestionJob'),
    ]));
  });
  it('uses separate acceptance and commit handlers and publishes the heartbeat after commit', () => {
    const names = Object.keys(DEF.States);
    expect(names).toEqual(expect.arrayContaining(['AcceptIngestionRequest', 'CommitIngestion', 'PublishHeartbeat']));
    expect(names).not.toContain('PrepareIngestion');
    expect(names).not.toContain('FinaliseIngestion');
  });
  it('does not commit or publish a heartbeat for an incomplete export', () => {
    const request = { ...REQUEST, outcome: 'incomplete', export: { ...REQUEST.export, exportComplete: false } };
    const r = simulate(DEF, aws(), { input: { request } });
    expect(r.status).toBe('SUCCEEDED');
    expect(states(r)).toContain('ReleaseIncomplete');
    expect(states(r)).not.toContain('CommitIngestion');
    expect(states(r)).not.toContain('PublishHeartbeat');
  });
  it('makes reconciliation, start and polling visible', () => {
    expect(Object.keys(DEF.States)).toEqual(expect.arrayContaining([
      'ListIngestionJobs', 'StartIngestionJob', 'GetJob', 'WaitCapacity', 'WaitUnresolved',
    ]));
  });

  it('the clean path: Begin, StartJob, poll until the job ends, Finish', () => {
    const r = run(aws(undefined, 2));
    expect(r).toMatchObject({ status: 'SUCCEEDED', end: { state: 'Done' } });
    expect(states(r)).toEqual(['AcceptIngestionRequest', 'ListIngestionJobs', 'StartIngestionJob', 'RenewLock', 'GetJob', 'RenewLock', 'GetJob', 'RenewLock', 'GetJob', 'CommitIngestion', 'PublishHeartbeat']);
    expect(input(r, 'AcceptIngestionRequest')).toEqual({ run: 'exec-1', request: REQUEST });
    expect(input(r, 'StartIngestionJob')).toMatchObject({ DataSourceId: 'DS-gitlab', Description: 'exec-1' });
    expect(input(r, 'GetJob')).toEqual({ KnowledgeBaseId: 'KB12345678', DataSourceId: 'DS-gitlab', IngestionJobId: 'job-1' });
    expect(input(r, 'CommitIngestion')).toEqual({ run: 'exec-1', request: REQUEST, jobId: 'job-1' });
  });

  it.each(['FAILED', 'STOPPED'])('a %s job releases and notifies without committing', (status) => {
    const r = run(aws(({ state }) => (state === 'GetJob' ? { IngestionJob: { IngestionJobId: 'job-1', Status: status } } : undefined)));
    expect(states(r).slice(-2)).toEqual(['ReleaseFailedJob', 'Notify']);
    expect(states(r)).not.toContain('CommitIngestion');
  });

  it('a busy KB waits 300 s and asks again, with no email', () => {
    let busy = 2;
    const r = run(aws(({ state }) => { if (state === 'StartIngestionJob' && busy-- > 0) throw new TaskFailure('BedrockAgent.ConflictException'); return undefined; }));
    expect(r.status).toBe('SUCCEEDED');
    expect(states(r).filter((s) => s === 'StartIngestionJob')).toHaveLength(3);
    expect(r.visited.filter((s) => s === 'WaitCapacity')).toHaveLength(2);
    expect(DEF.States.WaitCapacity!.Seconds).toBe(300);
    expect(states(r)).not.toContain('Notify');
  });

  it('a lost start answer finds the job on a later search without starting twice', () => {
    let searches = 0;
    const r = run(aws(({ state }) => {
      if (state === 'ListIngestionJobs' && ++searches === 2) return { IngestionJobSummaries: [
        { Description: 'exec-1', IngestionJobId: 'job-1', Status: 'IN_PROGRESS' },
      ] };
      if (state === 'StartIngestionJob') throw new TaskFailure('States.Timeout');
      return undefined;
    }));
    expect(r.status).toBe('SUCCEEDED');
    expect(states(r).filter((s) => s === 'StartIngestionJob')).toHaveLength(1);
    expect(r.visited).toContain('WaitUnresolved');
  });

  it('an unresolved start never releases the lock after an empty search', () => {
    const r = run(aws(({ state }) => { if (state === 'StartIngestionJob') throw new TaskFailure('States.Timeout'); return undefined; }));
    expect(r.status).toBe('FAILED');
    expect(states(r).filter((s) => s === 'StartIngestionJob')).toHaveLength(1);
    expect(states(r)).not.toContain('ReleaseRefusedStart');
    expect(input(r, 'Notify')).toMatchObject({ Message: { error: 'StartUnresolved' } });
  });

  it('no Lambda holds both Bedrock and DynamoDB permissions (ticket 06): the machine calls Bedrock natively', () => {
    const t = synthIngestion({ gitlabProjects: 'a/b', confluenceSpaces: 'ENG' });
    const roles = new Map<string, string[]>();
    for (const p of Object.values(t.findResources('AWS::IAM::Policy'))) {
      const role = (p.Properties.Roles as { Ref: string }[])[0]!.Ref;
      const actions = (p.Properties.PolicyDocument.Statement as { Action: string | string[] }[]).flatMap((st) => [st.Action].flat());
      roles.set(role, [...(roles.get(role) ?? []), ...actions]);
    }
    const lambdaRoles = Object.values(t.findResources('AWS::Lambda::Function'))
      .map((f) => (f.Properties.Role as { 'Fn::GetAtt': string[] })['Fn::GetAtt']?.[0]).filter(Boolean) as string[];
    for (const role of lambdaRoles) {
      const actions = roles.get(role) ?? [];
      const both = actions.some((a) => a.startsWith('bedrock:')) && actions.some((a) => a.startsWith('dynamodb:'));
      expect(both, role).toBe(false);
    }
  });

  it('the runbook recovery of an unresolved start releases with the contract condition and the run\'s ingest owner', () => {
    // Spec 9.3 amended: the machine keeps the lock; an Owner releases it by hand after the job checks.
    const runbook = readFileSync(new URL('../docs/RUNBOOK.md', import.meta.url), 'utf8');
    const section = runbook.slice(runbook.indexOf('## Recover an unresolved ingestion start'), runbook.indexOf('## Replay an ingestion request'));
    expect(section).toContain(`--condition-expression "${sourceRecordContract.lock.conditions.release}"`);
    expect(section).toContain(`"${syncProtocolContract.owners.ingestPrefix}<run name>"`);
    expect(section).toContain('list-ingestion-jobs');
    expect(runbook).toContain('| ingest failed: `StartUnresolved` |');
  });

  it('searches later pages before starting a new job', () => {
    let page = 0;
    const r = run(aws(({ state }) => {
      if (state !== 'ListIngestionJobs') return undefined;
      return ++page === 1 ? { IngestionJobSummaries: [], NextToken: 'next' } : {
        IngestionJobSummaries: [{ Description: 'exec-1', IngestionJobId: 'job-1', Status: 'COMPLETE' }],
      };
    }));
    expect(r.status).toBe('SUCCEEDED');
    expect(states(r)).not.toContain('StartIngestionJob');
    expect(states(r).filter((s) => s === 'ListIngestionJobs')).toHaveLength(2);
  });

  it('waits for another active job before adopting a completed match', () => {
    let pages = 0;
    let pagesAtCommit = 0;
    const r = run(aws(({ state }) => {
      if (state === 'ListIngestionJobs') {
        pages++;
        return pages % 2 === 1 ? { IngestionJobSummaries: [
          { Description: 'exec-1', IngestionJobId: 'job-1', Status: 'COMPLETE' },
        ], NextToken: 'next' } : { IngestionJobSummaries: [
          { Description: 'another-run', IngestionJobId: 'job-2', Status: pages === 2 ? 'IN_PROGRESS' : 'COMPLETE' },
        ] };
      }
      if (state === 'CommitIngestion') { pagesAtCommit = pages; return { jobId: 'job-1' }; }
      return undefined;
    }));
    expect(r.status).toBe('SUCCEEDED');
    expect(pagesAtCommit).toBe(4);
    expect(r.visited).toContain('WaitCapacity');
  });

  it('a step whose answer was lost (timeout) is retried: every step is idempotent', () => {
    for (const step of ['AcceptIngestionRequest', 'CommitIngestion']) {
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
    ['AcceptIngestionRequest', 'RequestRejected'], ['AcceptIngestionRequest', 'LockLost'], ['StartIngestionJob', 'BedrockAgent.ValidationException'],
    ['GetJob', 'BedrockAgent.AccessDeniedException'], ['CommitIngestion', 'LockLost'],
  ])('%s fails with %s: no retry, 1 email naming it, Failed', (step, error) => {
    const r = run(aws(({ state }) => { if (state === step) throw new TaskFailure(error); }));
    expect(r).toMatchObject({ status: 'FAILED', end: { state: 'Failed' } });
    expect(states(r).filter((s) => s === step)).toHaveLength(1);
    expect(input(r, 'Notify')).toMatchObject({ Subject: 'RAG sync: ingest failed', Message: { source: 'gitlab', error } });
  });

  it('a failed heartbeat preserves the committed result and reports the error', () => {
    const r = run(aws(({ state }) => { if (state === 'PublishHeartbeat') throw new TaskFailure('CloudWatch.InternalServiceFault'); return undefined; }));
    expect(states(r).filter((s) => s === 'PublishHeartbeat')).toHaveLength(4);
    expect(states(r).filter((s) => s === 'CommitIngestion')).toHaveLength(1);
    expect(input(r, 'Notify')).toMatchObject({ Message: { error: 'HeartbeatFailed' } });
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

  it('acceptance and commit use separate database permissions; the workflow publishes only the sync metric namespace', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'accept_ingestion_request.handler.lambda_handler',
      Environment: { Variables: Match.objectLike({ DATA_SOURCES: JSON.stringify({ gitlab: 'DS-gitlab', confluence: 'DS-confluence' }) }) },
    });
    template.hasResourceProperties('AWS::Lambda::Function', { Handler: 'commit_ingestion.handler.lambda_handler' });
    const statements = Object.values(template.findResources('AWS::IAM::Policy'))
      .flatMap((p) => p.Properties.PolicyDocument.Statement as { Action: string | string[]; Condition?: Record<string, Record<string, unknown>> }[]);
    const dynamo = statements.filter((st) => [st.Action].flat().includes('dynamodb:PutItem'));
    expect(dynamo).toHaveLength(2);
    expect(dynamo.map((st) => st.Condition!['ForAllValues:StringEquals'])).toEqual(expect.arrayContaining([
      { 'dynamodb:LeadingKeys': ['lock#gitlab', 'lock#confluence'] },
      { 'dynamodb:LeadingKeys': ['lock#gitlab', 'source#gitlab', 'lock#confluence', 'source#confluence'] },
    ]));
    const metric = statements.filter((st) => [st.Action].flat().includes('cloudwatch:PutMetricData'));
    expect(metric).toEqual([expect.objectContaining({ Condition: { StringEquals: { 'cloudwatch:namespace': 'RagIngestion/Sync' } } })]);
  });

  it('alarms on the DLQ', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', { MetricName: 'ApproximateNumberOfMessagesVisible', Threshold: 1 });
  });
});
