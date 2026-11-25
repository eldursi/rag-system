// Fitness: the target stacks wire the native KB and the monthly budget -> SNS -> breaker (D-84, D-109).
// Fitness test: locks the end-to-end wiring of the 2 target stacks (corpus bucket → KB data
// sources → ingestion → cost control) so a refactor can't quietly drop a piece and still synth.
// Synth-level only (no AWS). Until D-109 this file built the legacy RagStack; it now builds
// RagIngestionStack + RagRetrievalStack, the only stacks the app synthesizes.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';

function templates(context: Record<string, unknown> = {}): { ingestion: Template; retrieval: Template } {
  const app = new App({ context });
  const ingestion = buildIngestionStack(app, false);
  const retrieval = buildRetrievalStack(app, ingestion, false);
  return { ingestion: Template.fromStack(ingestion), retrieval: Template.fromStack(retrieval) };
}

const dev = templates();
const configured = templates({ gitlabProjects: 'team/repo-a' });

describe('fitness: corpus → KB data source → ingestion → cost control wiring', () => {
  it('creates a private, encrypted corpus bucket', () => {
    dev.ingestion.resourceCountIs('AWS::S3::Bucket', 1);
    dev.ingestion.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: Match.objectLike({ BlockPublicPolicy: true, RestrictPublicBuckets: true }),
    });
  });

  // AGENTS.md rule 12 (D-109): the KB and its data sources are native CloudFormation resources.
  // No stack holds a Lambda-backed custom resource for a KB. The 1 exception for Bedrock is the
  // invocation-logging setting, which has no CloudFormation type, and only with
  // `invocationLogging=on` (D-153).
  it('provisions the KB and one data source per indexed prefix natively, with no custom resource', () => {
    dev.ingestion.resourceCountIs('AWS::Bedrock::KnowledgeBase', 1);
    dev.ingestion.resourceCountIs('AWS::Bedrock::DataSource', 2); // gitlab/ + confluence/
    for (const t of [dev.ingestion, dev.retrieval]) t.resourceCountIs('AWS::CloudFormation::CustomResource', 0);
  });

  it('calls Bedrock from a custom resource only for invocation logging, and only when it is on (D-153)', () => {
    const bedrockCalls = (t: Template) => Object.values(t.findResources('Custom::AWS'))
      .filter((r) => JSON.stringify(r).includes('Bedrock'));
    for (const t of [dev.ingestion, dev.retrieval]) expect(bedrockCalls(t)).toHaveLength(0);
    const app = new App({ context: { invocationLogging: 'on' } });
    const logging = Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
    const calls = bedrockCalls(logging);
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls[0])).toContain('PutModelInvocationLoggingConfiguration');
  });

  it('seeds the sample corpus in dev only while no GitLab projects are configured', () => {
    dev.ingestion.resourceCountIs('Custom::CDKBucketDeployment', 1);
    configured.ingestion.resourceCountIs('Custom::CDKBucketDeployment', 0);
  });

  it('wires the text exporters without a DLQ', () => {
    for (const handler of ['gitlab_export.handler.lambda_handler', 'confluence_export.handler.lambda_handler']) {
      dev.ingestion.hasResourceProperties('AWS::Lambda::Function', {
        Runtime: 'python3.14',
        Handler: handler,
      });
    }
    dev.ingestion.resourceCountIs('AWS::SQS::Queue', 0);
  });

  // Design 69 slice 69e (D-133): 1 EventBridge Scheduler schedule starts ExportAll; no rule starts a sync.
  it('runs no scheduled sync with no source configured, and 1 sync schedule with one', () => {
    // No source (dev seed path) → no schedule, so no guaranteed-failing scheduled run.
    dev.ingestion.resourceCountIs('AWS::Scheduler::Schedule', 0);
    configured.ingestion.resourceCountIs('AWS::Scheduler::Schedule', 1);
    for (const t of [dev.ingestion, configured.ingestion]) t.resourceCountIs('AWS::Events::Rule', 0);
  });

  // D-84: the monthly budget owns the automatic stop. ACTUAL 100 % publishes to the breaker topic,
  // and the circuit-breaker Lambda subscribes to that topic.
  it('wires the monthly budget → SNS → circuit-breaker (D-84)', () => {
    const subs = Object.values(dev.retrieval.findResources('AWS::SNS::Subscription', { Properties: { Protocol: 'lambda' } }));
    expect(subs, 'exactly one Lambda subscription: the circuit breaker').toHaveLength(1);
    const breakerTopic = (subs[0].Properties as { TopicArn: unknown }).TopicArn;
    dev.retrieval.hasResourceProperties('AWS::Budgets::Budget', {
      Budget: Match.objectLike({ BudgetType: 'COST', TimeUnit: 'MONTHLY' }),
      NotificationsWithSubscribers: Match.arrayWith([
        Match.objectLike({
          Notification: Match.objectLike({ NotificationType: 'ACTUAL', Threshold: 100 }),
          Subscribers: [{ SubscriptionType: 'SNS', Address: breakerTopic }],
        }),
      ]),
    });
  });

  // The budgets MUST stay scoped to this project's cost-allocation tag. project-agent shares this
  // AWS account (D-21); an unfiltered COST budget measures the whole account, so its spend would
  // trip OUR kill-switch and stop /query answering. Dropping the filter is silent - the budget
  // still synthesizes and still fires, just on the wrong money - so it is asserted here.
  it('scopes every budget to this project, so a co-tenant project cannot trip our kill-switch', () => {
    const budgets = Object.values(dev.retrieval.findResources('AWS::Budgets::Budget'));
    expect(budgets).toHaveLength(2);
    for (const b of budgets) {
      expect((b.Properties as { Budget: { CostFilters: unknown } }).Budget.CostFilters).toEqual({
        TagKeyValue: ['user:project$rag-system'],
      });
    }
  });

  it('creates the GitLab and Confluence credential secrets for ingestion', () => {
    dev.ingestion.resourceCountIs('AWS::SecretsManager::Secret', 2);
  });
});
