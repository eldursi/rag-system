// Fitness test file: enforces ADR-0016/0017 stack ownership — evidence resources live in
// IngestionStack, serving resources live in RetrievalStack, and neither drifts into the other.
import { describe, it } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';

// FITNESS (ADR-0016/0017, author-owned): the two-stack split. IngestionStack owns the corpus,
// the exact index, and the S3 Vectors Knowledge Base; RetrievalStack owns /query serving.
// Resources must never drift across the boundary.
describe('fitness: stack ownership (ADR-0016/0017)', () => {
  const app = new App();
  const ingestion = buildIngestionStack(app, false);
  const retrieval = buildRetrievalStack(app, ingestion, false);
  const template = Template.fromStack(ingestion);
  const retrievalTemplate = Template.fromStack(retrieval);

  // Verifies the S3 Vectors index carries the exact parameters the design pins (docs/11 Part 1):
  // float32/1024/cosine for Titan V2, and the long sidecar fields kept non-filterable so they
  // don't consume the 1 KB filterable-metadata budget.
  it('IngestionStack owns the S3 Vectors index with the pinned parameters', () => {
    template.resourceCountIs('AWS::S3Vectors::VectorBucket', 1);
    template.hasResourceProperties('AWS::S3Vectors::Index', {
      DataType: 'float32',
      Dimension: 1024,
      DistanceMetric: 'cosine',
      MetadataConfiguration: { NonFilterableMetadataKeys: ['url', 'title', 'commit'] },
    });
  });

  // Verifies the KB is the classic VECTOR type on S3_VECTORS storage wired by ARNs — the
  // ADR-0017 engine, provisioned natively (no custom-resource Lambda in this path).
  it('IngestionStack owns the S3 Vectors knowledge base', () => {
    template.hasResourceProperties('AWS::Bedrock::KnowledgeBase', {
      KnowledgeBaseConfiguration: Match.objectLike({ Type: 'VECTOR' }),
      StorageConfiguration: Match.objectLike({
        Type: 'S3_VECTORS',
        S3VectorsConfiguration: Match.objectLike({
          VectorBucketArn: Match.anyValue(),
          IndexArn: Match.anyValue(),
        }),
      }),
    });
  });

  // Verifies chunking is the pinned one-way-door choice (docs/11 D2) and deletes propagate so a
  // tombstoned doc leaves the index (invariant #10).
  it('IngestionStack data source pins fixed chunking and delete propagation', () => {
    template.hasResourceProperties('AWS::Bedrock::DataSource', {
      DataDeletionPolicy: 'DELETE',
      DataSourceConfiguration: Match.objectLike({ Type: 'S3' }),
      VectorIngestionConfiguration: Match.objectLike({
        ChunkingConfiguration: Match.objectLike({
          ChunkingStrategy: 'FIXED_SIZE',
          FixedSizeChunkingConfiguration: { MaxTokens: 512, OverlapPercentage: 20 },
        }),
      }),
    });
  });

  // Verifies serving resources cannot drift into the evidence stack.
  it('IngestionStack has no serving API', () => {
    template.resourceCountIs('AWS::ApiGateway::RestApi', 0);
  });

  // Verifies the evidence spine is present: corpus bucket, exact table, export Lambda + DLQ.
  it('IngestionStack owns the evidence spine', () => {
    template.resourceCountIs('AWS::DynamoDB::Table', 1);
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }],
    });
    template.resourceCountIs('AWS::SQS::Queue', 2); // gitlab + confluence export DLQs
    // Confluence multimodal capture is present, and the data source indexes both source prefixes.
    template.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'confluence_export.handler.lambda_handler',
    });
    template.hasResourceProperties('AWS::Bedrock::DataSource', {
      DataSourceConfiguration: Match.objectLike({
        S3Configuration: Match.objectLike({ InclusionPrefixes: ['gitlab/', 'confluence/'] }),
      }),
    });
  });

  // Verifies the serving stack runs the s3-vectors engine: /query REST API present, the query
  // Lambda selects the engine via RETRIEVAL_BACKEND, and RetrieveAndGenerate is granted (the
  // managed engine's AgenticRetrieveStream '*' grant must NOT exist on this stack).
  it('RetrievalStack serves /query on the s3-vectors engine', () => {
    retrievalTemplate.resourceCountIs('AWS::ApiGateway::RestApi', 1);
    retrievalTemplate.hasResourceProperties('AWS::Lambda::Function', {
      Environment: Match.objectLike({
        Variables: Match.objectLike({ RETRIEVAL_BACKEND: 's3-vectors' }),
      }),
    });
    retrievalTemplate.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({ Action: Match.arrayWith(['bedrock:RetrieveAndGenerate']) }),
        ]),
      }),
    });
    const policies = retrievalTemplate.findResources('AWS::IAM::Policy');
    for (const [id, policy] of Object.entries(policies)) {
      const statements = (policy.Properties as { PolicyDocument: { Statement: { Action: unknown }[] } })
        .PolicyDocument.Statement;
      for (const s of statements) {
        const actions = Array.isArray(s.Action) ? s.Action : [s.Action];
        if (actions.includes('bedrock:AgenticRetrieveStream')) {
          throw new Error(`RetrievalStack policy ${id} grants AgenticRetrieveStream — wrong engine`);
        }
      }
    }
  });

  // Verifies evidence resources cannot drift into the serving stack: no bucket, no KB, no
  // vector store, no data source.
  it('RetrievalStack owns no evidence resources', () => {
    retrievalTemplate.resourceCountIs('AWS::S3::Bucket', 0);
    retrievalTemplate.resourceCountIs('AWS::Bedrock::KnowledgeBase', 0);
    retrievalTemplate.resourceCountIs('AWS::Bedrock::DataSource', 0);
    retrievalTemplate.resourceCountIs('AWS::S3Vectors::VectorBucket', 0);
  });
});
