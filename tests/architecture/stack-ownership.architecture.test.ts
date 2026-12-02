// Architecture test (ADR-0016/0017): evidence resources live in RagIngestionStack, serving resources in
// RagRetrievalStack, and neither drifts into the other. The sync machines' paths are pinned in
// architecture/sync-machines (ExportSource), ingest-source-construct.test.ts (IngestSource) and architecture/source-record.
import { describe, it, expect } from 'vitest';
import { Match, type Template } from 'aws-cdk-lib/assertions';
import { definitions } from '../support/asl-simulator.js';
import { synthIngestion, synthRetrieval, synthStacks } from '../support/synth.js';

// Both sources configured: the 2 sync machines exist.
const configuredTemplate = (): Template => synthIngestion({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' });

// ARCHITECTURE TEST (ADR-0016/0017, author-owned): the two-stack split. IngestionStack owns the corpus,
// the exact index, and the S3 Vectors Knowledge Base; RetrievalStack owns /query serving.
// Resources must never drift across the boundary.
describe('architecture: stack ownership (ADR-0016/0017)', () => {
  const { ingestionTemplate: template, retrievalTemplate } = synthStacks();

  // Cannot change in place (D-22): float32/1024/cosine for Titan V2. The KB's own AMAZON_BEDROCK_TEXT and
  // AMAZON_BEDROCK_METADATA must be non-filterable, or large chunks are rejected at ingestion.
  it('IngestionStack owns the S3 Vectors index with the pinned parameters', () => {
    template.resourceCountIs('AWS::S3Vectors::VectorBucket', 1);
    template.hasResourceProperties('AWS::S3Vectors::Index', {
      DataType: 'float32',
      Dimension: 1024,
      DistanceMetric: 'cosine',
      MetadataConfiguration: {
        NonFilterableMetadataKeys: ['AMAZON_BEDROCK_TEXT', 'AMAZON_BEDROCK_METADATA', 'url', 'title', 'commit'],
      },
    });
  });

  // D-255: nothing in RagRetrievalStack reads the KB id since D-254, so IngestionStack exports none.
  it('IngestionStack exports no Knowledge Base id', () => {
    const outputs = Object.keys(template.toJSON().Outputs ?? {});
    expect(outputs.filter((key) => key.includes('KnowledgeBaseId'))).toEqual([]);
  });

  // Verifies the KB is the classic VECTOR type on S3_VECTORS storage wired by ARNs - the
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

  // 1 data source per prefix (an S3 data source takes at most 1 inclusion prefix), each with the
  // chunking that cannot change in place (ADR-0021). The `-sem` name suffix lets a replacement avoid a name clash (D-22).
  it('IngestionStack has one single-prefix data source per indexed prefix', () => {
    template.resourceCountIs('AWS::Bedrock::DataSource', 2);
    for (const prefix of ['gitlab/', 'confluence/']) {
      template.hasResourceProperties('AWS::Bedrock::DataSource', {
        Name: `rag-s3v-kb-s3-${prefix.replace('/', '')}-sem`,
        DataDeletionPolicy: 'DELETE',
        DataSourceConfiguration: Match.objectLike({
          Type: 'S3',
          S3Configuration: Match.objectLike({ InclusionPrefixes: [prefix] }),
        }),
        VectorIngestionConfiguration: Match.objectLike({
          ChunkingConfiguration: {
            ChunkingStrategy: 'SEMANTIC',
            SemanticChunkingConfiguration: { MaxTokens: 512, BufferSize: 1, BreakpointPercentileThreshold: 95 },
          },
        }),
      });
    }
  });

  // Verifies serving resources cannot drift into the evidence stack.
  it('IngestionStack has no serving API', () => {
    template.resourceCountIs('AWS::ApiGateway::RestApi', 0);
  });

  // Verifies the evidence spine is present: corpus bucket, exact table, source-freshness/pause
  // control table, export Lambda. The control table remains evidence-owned so the sync
  // workflow can write verified last complete syncs without reversing the stack dependency.
  it('IngestionStack owns the evidence spine', () => {
    template.resourceCountIs('AWS::DynamoDB::Table', 2);
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }],
    });
    // The exporters have no dead-letter queue (D-135): the machines invoke them synchronously.
    template.resourceCountIs('AWS::SQS::Queue', 0);
    template.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'confluence_export.handler.lambda_handler',
    });
  });

  // Verifies the serving stack runs the s3-vectors engine: /query REST API present, a query
  // Lambda, and the Converse call granted. The managed-KB engine was removed (D-127).
  it('RetrievalStack serves /query on the s3-vectors engine', () => {
    retrievalTemplate.resourceCountIs('AWS::ApiGateway::RestApi', 1);
    retrievalTemplate.hasResourceProperties('AWS::Lambda::Function', {
      Environment: Match.objectLike({
        Variables: Match.objectLike({ CONVERSATION_TABLE_NAME: Match.anyValue() }),
      }),
    });
    retrievalTemplate.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({ Action: Match.arrayWith(['bedrock:InvokeModel']) }),
        ]),
      }),
    });
  });

  // Raw feedback must age out, and the target audit sink must share the same one-month
  // retention policy as operational logs. Collection alone is not a retention implementation.
  it('enforces one-month audit and feedback retention in the target stack', () => {
    const feedback = Object.entries(retrievalTemplate.findResources('AWS::DynamoDB::Table'))
      .find(([id]) => id.includes('FeedbackTable'))?.[1];
    expect(feedback).toBeDefined();
    expect((feedback?.Properties as { TimeToLiveSpecification?: unknown }).TimeToLiveSpecification)
      .toEqual({ AttributeName: 'ttl', Enabled: true });
    retrievalTemplate.hasResourceProperties('AWS::Logs::LogGroup', {
      LogGroupName: '/rag/audit-retrieval',
      RetentionInDays: 30,
    });
  });

  // Context values reach the query Lambda's env, so they are tuned by deploy context, not console edits.
  it('threads numberOfResults / suppressDeprecated context into the query Lambda', () => {
    synthRetrieval({ numberOfResults: '20', suppressDeprecated: 'false' }).hasResourceProperties('AWS::Lambda::Function', {
      Environment: Match.objectLike({
        Variables: Match.objectLike({
          NUMBER_OF_RESULTS: '20',
          SUPPRESS_DEPRECATED: 'false',
        }),
      }),
    });
  });

  // Verifies evidence resources cannot drift into the serving stack: no bucket, no KB, no
  // vector store, no data source.
  it('RetrievalStack owns no evidence resources', () => {
    retrievalTemplate.resourceCountIs('AWS::S3::Bucket', 0);
    retrievalTemplate.resourceCountIs('AWS::Bedrock::KnowledgeBase', 0);
    retrievalTemplate.resourceCountIs('AWS::Bedrock::DataSource', 0);
    retrievalTemplate.resourceCountIs('AWS::S3Vectors::VectorBucket', 0);
  });

  // With no exporter configured there is no state machine; with exporters, 2 Standard machines own
  // the sync (ADR-0022): ExportSource (exports, 1 execution per source) and IngestSource (ingestion job, commit).
  it('ExportSource and IngestSource are the only sync owners when exporters are configured', () => {
    template.resourceCountIs('AWS::StepFunctions::StateMachine', 0); // unconfigured default

    const t = configuredTemplate();
    t.resourceCountIs('AWS::StepFunctions::StateMachine', 2);
    for (const machine of Object.values(t.findResources('AWS::StepFunctions::StateMachine'))) {
      expect(machine.Properties.StateMachineType ?? 'STANDARD').toBe('STANDARD'); // Express caps at 5 min (ADR-0016)
    }
    expect(Object.keys(definitions(t)).map((id) => /^(ExportSource|IngestSource)/.exec(id)?.[1]).sort()).toEqual(['ExportSource', 'IngestSource']);
  });

  // The control table also holds the Content pause. Each exporter's engine writes only its
  // own source record (`lock#<source>`, `source#<source>`, D-70): a blanket grant would let an
  // exporter bug clear an Owner's pause or write the other source's last complete sync.
  // Ticket 01: the exporters write no source record. ExportSource writes only the lock items, natively;
  // only sync_ingest writes a last complete sync.
  it('exporters write no source record; ExportSource writes only the lock items; only CommitIngestion writes the last complete sync', () => {
    const policies = Object.entries(configuredTemplate().findResources('AWS::IAM::Policy'));
    const writes = policies.flatMap(([id, policy]) =>
      ((policy.Properties.PolicyDocument.Statement ?? []) as unknown[])
        .filter((st) => JSON.stringify(st).includes('dynamodb:PutItem') && JSON.stringify(st).includes('FreshnessTable'))
        .map((st) => ({ id, text: JSON.stringify(st) })));
    expect(writes.filter((w) => /^(Ingestion|ConfluenceIngestion)ExportFn/.test(w.id))).toEqual([]);
    const exportMachine = writes.filter((w) => w.id.startsWith('ExportSourceMachineRole'));
    expect(exportMachine).toHaveLength(1);
    expect(exportMachine[0]!.text).toContain('"lock#gitlab","lock#confluence"');
    expect(exportMachine[0]!.text).not.toContain('source#');
    const lastSync = writes.filter((w) => w.text.includes('source#'));
    expect(lastSync.map((w) => w.id)).toEqual([expect.stringMatching(/^IngestSourceCommit/)]);
    for (const { text } of writes) {
      expect(text).not.toContain('lock#*');
      expect(text).not.toContain('source#*');
      // ForAllValues is true when the request carries no values at all; Null closes that on Allow.
      expect(text).toContain('Null');
      // Never the Content pause item.
      expect(text).not.toContain('"content-pause"');
    }
  });
});
