// Architecture test (D-109): the 2 target stacks wire the corpus bucket to the native KB data sources and the
// importers. Budget wiring is pinned in architecture/cost-controls; the sync schedule in architecture/sync-cadence.
import { describe, it, expect } from 'vitest';
import type { Template } from 'aws-cdk-lib/assertions';
import { synthRetrieval, synthStacks } from '../support/synth.js';

function templates(context: Record<string, unknown> = {}): { ingestion: Template; retrieval: Template } {
  const { ingestionTemplate, retrievalTemplate } = synthStacks(context);
  return { ingestion: ingestionTemplate, retrieval: retrievalTemplate };
}

const dev = templates();
const configured = templates({ gitlabProjects: 'team/repo-a' });

describe('architecture: corpus → KB data source → ingestion wiring', () => {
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
    const logging = synthRetrieval({ invocationLogging: 'on' });
    const calls = bedrockCalls(logging);
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls[0])).toContain('PutModelInvocationLoggingConfiguration');
  });

  it('seeds the sample corpus in dev only while no GitLab projects are configured', () => {
    dev.ingestion.resourceCountIs('Custom::CDKBucketDeployment', 1);
    configured.ingestion.resourceCountIs('Custom::CDKBucketDeployment', 0);
  });

  it('wires the text importers without a DLQ', () => {
    for (const handler of ['gitlab_import.handler.lambda_handler', 'confluence_import.handler.lambda_handler']) {
      dev.ingestion.hasResourceProperties('AWS::Lambda::Function', {
        Runtime: 'python3.14',
        Handler: handler,
      });
    }
    dev.ingestion.resourceCountIs('AWS::SQS::Queue', 0);
  });

  // No source (dev seed path): no schedule, so no scheduled run that is sure to fail.
  it('runs no scheduled sync with no source configured', () => {
    dev.ingestion.resourceCountIs('AWS::Scheduler::Schedule', 0);
    for (const t of [dev.ingestion, configured.ingestion]) t.resourceCountIs('AWS::Events::Rule', 0);
  });

  it('creates the GitLab and Confluence credential secrets for ingestion', () => {
    dev.ingestion.resourceCountIs('AWS::SecretsManager::Secret', 2);
  });
});
