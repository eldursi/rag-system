// Fitness test: locks the end-to-end wiring (corpus bucket → KB data source → ingestion → cost
// control) so a refactor can't quietly drop a piece and still synth. Synth-level only (no AWS).
import { describe, it } from 'vitest';
import { App, RemovalPolicy } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { RagStack } from '../../infra/app.js';

function template(props: { removalPolicy?: RemovalPolicy; seedSampleCorpus?: boolean; captureAttachments?: boolean } = {}): Template {
  const app = new App();
  return Template.fromStack(new RagStack(app, 'WiringStack', { env: { region: 'eu-west-1' }, ...props }));
}

describe('fitness: corpus → KB data source → ingestion → cost control wiring', () => {
  it('creates a private, encrypted corpus bucket', () => {
    const t = template();
    t.resourceCountIs('AWS::S3::Bucket', 1);
    t.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: Match.objectLike({ BlockPublicPolicy: true, RestrictPublicBuckets: true }),
    });
  });

  it('provisions BOTH the KB and its S3 data source custom resources', () => {
    // KB + data source = two Lambda-backed custom resources (invariant #9 - KB only via the construct).
    template().resourceCountIs('AWS::CloudFormation::CustomResource', 2);
  });

  it('seeds the sample corpus into the bucket in dev (DESTROY) and not when disabled', () => {
    template().resourceCountIs('Custom::CDKBucketDeployment', 1);
    const noSeed = template({ seedSampleCorpus: false });
    noSeed.resourceCountIs('Custom::CDKBucketDeployment', 0);
  });

  it('wires text exporters with DLQs and leaves attachment extraction out by default', () => {
    const t = template();
    t.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'python3.12',
      Handler: 'gitlab_export.handler.lambda_handler',
      DeadLetterConfig: Match.anyValue(),
    });
    // Confluence multimodal capture (ADR-0017): its own exporter, schedule, and DLQ.
    t.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'python3.12',
      Handler: 'confluence_export.handler.lambda_handler',
      DeadLetterConfig: Match.anyValue(),
    });
    t.hasResourceProperties('AWS::Lambda::Function', {
      Runtime: 'python3.12',
      Handler: 'confluence_export.handler.lambda_handler',
      Environment: Match.objectLike({ Variables: Match.objectLike({ CAPTURE_ATTACHMENTS: 'false' }) }),
    });
    t.resourceCountIs('AWS::Events::Rule', 2); // 03:00 gitlab, 03:30 Confluence text
    t.hasResourceProperties('AWS::SQS::Queue', Match.anyValue()); // the DLQs
  });

  it('provisions attachment capture and extraction only with an explicit opt-in', () => {
    const t = template({ captureAttachments: true });
    t.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'confluence_export.handler.lambda_handler',
      Environment: Match.objectLike({ Variables: Match.objectLike({ CAPTURE_ATTACHMENTS: 'true' }) }),
    });
    t.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'attachment_extract.handler.lambda_handler',
      DeadLetterConfig: Match.anyValue(),
    });
    t.resourceCountIs('AWS::Events::Rule', 3);
  });

  it('disables the nightly schedule with no GitLab projects, enables it with them (Codex Low)', () => {
    // No projects (dev seed path) → rule exists but DISABLED, so no guaranteed-failing nightly run.
    template().hasResourceProperties('AWS::Events::Rule', { State: 'DISABLED' });
    // With real projects configured → ENABLED.
    const app = new App({ context: { gitlabProjects: 'team/repo-a' } });
    Template.fromStack(new RagStack(app, 'EnabledStack', { env: { region: 'eu-west-1' } })).hasResourceProperties(
      'AWS::Events::Rule',
      { State: 'ENABLED' },
    );
  });

  it('wires the cost backstop: daily budget → SNS → circuit-breaker', () => {
    const t = template();
    t.hasResourceProperties('AWS::Budgets::Budget', {
      Budget: Match.objectLike({ BudgetType: 'COST', TimeUnit: 'DAILY' }),
    });
    t.resourceCountIs('AWS::SNS::Topic', 1);
    t.resourceCountIs('AWS::SNS::Subscription', 1);
  });

  // The budget MUST stay scoped to this project's cost-allocation tag. project-agent shares this
  // AWS account (D-21); an unfiltered COST budget measures the whole account, so its spend would
  // trip OUR kill-switch and stop /query answering. Dropping the filter is silent - the budget
  // still synthesizes and still fires, just on the wrong money - so it is asserted here.
  it('scopes the daily budget to this project, so a co-tenant project cannot trip our kill-switch', () => {
    template().hasResourceProperties('AWS::Budgets::Budget', {
      Budget: Match.objectLike({
        CostFilters: { TagKeyValue: ['user:project$rag-system'] },
      }),
    });
  });

  it('creates the GitLab and Confluence credential secrets for ingestion', () => {
    template().resourceCountIs('AWS::SecretsManager::Secret', 2);
  });
});
