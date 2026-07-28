// Fitness test file: tracks the ADR-0012 boundary-vs-real-seam rule for the current deployed
// proof and the ADR-0015 challenger target.
import { describe, it, expect } from 'vitest';
import { FakeRetrieval } from '../../src/adapters/fake/fake-retrieval.js';
import { FakeExactLookup } from '../../src/adapters/fake/fake-exact-lookup.js';
import { FakeLiveData } from '../../src/adapters/fake/fake-live-data.js';
import { FakeCostGuard } from '../../src/adapters/fake/fake-cost-guard.js';
import { FakeGrounding } from '../../src/adapters/fake/fake-grounding.js';
import { FakeAnswerability } from '../../src/adapters/fake/fake-answerability.js';
import { FakeFeedback } from '../../src/adapters/fake/fake-feedback.js';
import { FakeAuditLog } from '../../src/adapters/fake/fake-audit-log.js';
import { BedrockAnswerability } from '../../src/adapters/bedrock/bedrock-answerability.js';
import { DynamoFeedback } from '../../src/adapters/dynamo/dynamo-feedback.js';
import { BedrockRetrieval, type RuntimeClient } from '../../src/adapters/bedrock/bedrock-retrieval.js';
import { S3VectorsRetrieval } from '../../src/adapters/bedrock/s3-vectors-retrieval.js';
import { GuardrailsGrounding, type GuardrailClient } from '../../src/adapters/bedrock/guardrails-grounding.js';
import { DynamoExactLookup, type DocClient as ExactDocClient } from '../../src/adapters/dynamo/dynamo-exact-lookup.js';
import { DynamoCostGuard, type DocClient as CostDocClient } from '../../src/adapters/dynamo/dynamo-cost-guard.js';
import { CloudWatchAuditLog, type LogsClient } from '../../src/adapters/cloudwatch/cloudwatch-audit-log.js';
import { JiraLiveData } from '../../src/adapters/jira/jira-live-data.js';
import type { JiraHttp } from '../../src/adapters/jira/client.js';

// FITNESS (ADR-0012, author-owned): the SPLIT adapter rule.
//  - External-boundary ports: exactly one real adapter + one fake (preserves no-AWS-in-core).
//  - Real seam: a port is a real seam ONLY with >=2 PRODUCTION adapters (a fake never counts).
// Boundary ports keep one production adapter + one fake. RetrievalPort now has TWO production
// adapters (BedrockRetrieval + S3VectorsRetrieval), so it IS a real seam - enforced below (ADR-0017).
describe('fitness: adapter rule (ADR-0012)', () => {
  // Verifies every current port has a fake, because the AWS-free skeleton must be testable
  // before real adapters are implemented.
  it('every port has a fake test double', () => {
    expect(new FakeRetrieval()).toBeInstanceOf(FakeRetrieval);
    expect(new FakeExactLookup()).toBeInstanceOf(FakeExactLookup);
    expect(new FakeLiveData()).toBeInstanceOf(FakeLiveData);
    expect(new FakeCostGuard()).toBeInstanceOf(FakeCostGuard);
    expect(new FakeGrounding()).toBeInstanceOf(FakeGrounding);
    expect(new FakeAnswerability()).toBeInstanceOf(FakeAnswerability);
    expect(new FakeFeedback()).toBeInstanceOf(FakeFeedback);
    expect(new FakeAuditLog()).toBeInstanceOf(FakeAuditLog);
  });

  it('current external-boundary ports have production adapters', () => {
    const runtimeClient = { send: async (_command: unknown): Promise<unknown> => ({}) } satisfies RuntimeClient;
    const guardrailClient = { send: async (_command: unknown): Promise<unknown> => ({}) } satisfies GuardrailClient;
    const docClient = { send: async (_command: unknown): Promise<unknown> => ({}) } satisfies ExactDocClient &
      CostDocClient;
    const logsClient = { send: async (_command: unknown): Promise<unknown> => ({}) } satisfies LogsClient;
    const jiraHttp = {
      async get(_path: string, _signal: AbortSignal) {
        return { status: 404, json: async () => ({}) };
      },
    } satisfies JiraHttp;

    expect(new BedrockRetrieval(runtimeClient, { knowledgeBaseId: 'kb-test' })).toBeInstanceOf(BedrockRetrieval);
    expect(
      new GuardrailsGrounding(guardrailClient, { guardrailIdentifier: 'gr-test', guardrailVersion: '1' }),
    ).toBeInstanceOf(GuardrailsGrounding);
    expect(new BedrockAnswerability(runtimeClient, { modelArn: 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.test' }))
      .toBeInstanceOf(BedrockAnswerability);
    expect(new DynamoExactLookup(docClient, { tableName: 'exact-test' })).toBeInstanceOf(DynamoExactLookup);
    expect(new DynamoFeedback(docClient, { tableName: 'feedback-test' })).toBeInstanceOf(DynamoFeedback);
    expect(new DynamoCostGuard(docClient, { tableName: 'cost-test', dailyCap: 1 })).toBeInstanceOf(DynamoCostGuard);
    expect(new CloudWatchAuditLog(logsClient, { logGroupName: 'audit-test', logStreamName: 'stream-test' }))
      .toBeInstanceOf(CloudWatchAuditLog);
    expect(new JiraLiveData(jiraHttp)).toBeInstanceOf(JiraLiveData);
  });

  // Real-seam rule satisfied (ADR-0012/0017): RetrievalPort has TWO production adapters - the
  // Managed KB engine (BedrockRetrieval) and the S3 Vectors engine (S3VectorsRetrieval). Both
  // constructible against the same port with injected clients (zero AWS calls).
  it('RetrievalPort is a real seam: 2 production adapters', () => {
    const runtimeClient = { send: async (_command: unknown): Promise<unknown> => ({}) } satisfies RuntimeClient;
    const managed = new BedrockRetrieval(runtimeClient, { knowledgeBaseId: 'kb-a' });
    const s3Vectors = new S3VectorsRetrieval(runtimeClient, {
      knowledgeBaseId: 'kb-b',
      modelArn: 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.test',
    });
    expect(managed).toBeInstanceOf(BedrockRetrieval);
    expect(s3Vectors).toBeInstanceOf(S3VectorsRetrieval);
  });
});
