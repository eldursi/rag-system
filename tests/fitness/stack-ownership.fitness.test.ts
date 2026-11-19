// Fitness test file: enforces ADR-0016/0017 stack ownership - evidence resources live in
// IngestionStack, serving resources live in RetrievalStack, and neither drifts into the other.
// The sync-owner tests changed on purpose in design 69 slice 69e (D-133): 2 machines, new state names.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';
import { definitions, simulate, type AslDefinition, type AslState } from '../support/asl-simulator.js';

// Both sources configured: the 2 sync machines exist (design 69 v5.3, slice 69e).
function configuredTemplate(): Template {
  return Template.fromStack(buildIngestionStack(
    new App({ context: { gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' } }), false));
}
// The 2 machine definitions, keyed by machine: `ExportAll`, `IngestAll`.
function syncDefinitions(): Record<string, AslDefinition> {
  return Object.fromEntries(Object.entries(definitions(configuredTemplate()))
    .map(([id, def]) => [id.startsWith('ExportAll') ? 'ExportAll' : id.startsWith('IngestAll') ? 'IngestAll' : id, def]));
}
// Every state, including those inside Parallel branches and Map item processors.
function allStates(def: AslDefinition): [string, AslState][] {
  return Object.entries(def.States).flatMap(([n, st]): [string, AslState][] =>
    [[n, st], ...[...(st.Branches ?? []), ...(st.ItemProcessor ? [st.ItemProcessor] : [])].flatMap(allStates)]);
}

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
  // float32/1024/cosine for Titan V2, and the large free-text metadata kept non-filterable so it
  // stays under the S3 Vectors 2048-byte filterable-metadata cap. LIVE-CORRECTED 2026-07-28: the
  // KB's own `AMAZON_BEDROCK_TEXT` (chunk body) + `AMAZON_BEDROCK_METADATA` MUST be non-filterable
  // or big chunks are rejected at ingestion (they were, 8/10 seed docs). The prior pin
  // (['url','title','commit']) was the bug - those keys the KB never even writes.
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

  // Verifies the data-source model: ONE data source per prefix (the classic S3 data source
  // allows at most one inclusion prefix - CFN docs; Codex 019f609c High #2), each pinning the
  // one-way-door chunking choice and delete propagation (AGENTS.md rule 7). Chunking is SEMANTIC
  // (ADR-0021, D-128); the `-sem` name lets CloudFormation create the replacement data source
  // before it deletes the old one without a name conflict (D-22).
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
  // control table, export Lambda + DLQ. The control table remains evidence-owned so the sync
  // workflow can write verified watermarks without reversing the stack dependency.
  it('IngestionStack owns the evidence spine', () => {
    template.resourceCountIs('AWS::DynamoDB::Table', 2);
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }],
    });
    // At least the two text-export DLQs. A lower bound, not an exact count: the sync schedule
    // (EventBridge Scheduler) needs its own dead-letter queue, and an exact assertion here would make
    // adding required failure-handling a test failure rather than an improvement.
    expect(Object.keys(template.findResources('AWS::SQS::Queue')).length).toBeGreaterThanOrEqual(2);
    template.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'confluence_export.handler.lambda_handler',
    });
  });

  // Verifies the serving stack runs the s3-vectors engine: /query REST API present, a query
  // Lambda on the KB, and RetrieveAndGenerate granted. The managed-KB engine was removed (D-127).
  it('RetrievalStack serves /query on the s3-vectors engine', () => {
    retrievalTemplate.resourceCountIs('AWS::ApiGateway::RestApi', 1);
    retrievalTemplate.hasResourceProperties('AWS::Lambda::Function', {
      Environment: Match.objectLike({
        Variables: Match.objectLike({ KNOWLEDGE_BASE_ID: Match.anyValue() }),
      }),
    });
    retrievalTemplate.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({ Action: Match.arrayWith(['bedrock:RetrieveAndGenerate']) }),
        ]),
      }),
    });
  });

  // P6b: raw feedback must age out, and the target audit sink must share the same one-month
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

  // Verifies the s3-vectors runtime toggles are first-class IaC (Codex Low): context values reach
  // the query Lambda's env, so they're tuned via `cdk deploy --context`, not console edits.
  it('threads numberOfResults / suppressDeprecated context into the query Lambda', () => {
    const app2 = new App({
      context: { numberOfResults: '20', suppressDeprecated: 'false' },
    });
    const ing = buildIngestionStack(app2, false);
    const ret = Template.fromStack(buildRetrievalStack(app2, ing, false));
    ret.hasResourceProperties('AWS::Lambda::Function', {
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

  // Verifies sync ownership (design 69 v5.3, slice 69e, D-133): with no exporter configured there
  // is NO state machine; with exporters configured 2 Standard machines own the sync - ExportAll
  // (exports, then starts IngestAll) and IngestAll (1 ingestion job at a time, commit). Exporter
  // Lambdas run with TRIGGER_INGESTION=false: only IngestAll starts a job.
  it('ExportAll and IngestAll are the only sync owners when exporters are configured', () => {
    template.resourceCountIs('AWS::StepFunctions::StateMachine', 0); // unconfigured default

    const t = configuredTemplate();
    t.resourceCountIs('AWS::StepFunctions::StateMachine', 2);
    for (const machine of Object.values(t.findResources('AWS::StepFunctions::StateMachine'))) {
      expect(machine.Properties.StateMachineType ?? 'STANDARD').toBe('STANDARD'); // Express caps at 5 min (ADR-0016)
    }
    expect(Object.keys(syncDefinitions()).sort()).toEqual(['ExportAll', 'IngestAll']);
    for (const handler of ['gitlab_export.handler.lambda_handler', 'confluence_export.handler.lambda_handler']) {
      t.hasResourceProperties('AWS::Lambda::Function', {
        Handler: handler,
        Environment: Match.objectLike({ Variables: Match.objectLike({ TRIGGER_INGESTION: 'false' }) }),
      });
    }
  });

  // F3: a COMPLETE ingestion job with zero document failures proves Bedrock indexed what was in
  // S3 - NOT that S3 holds the whole source. Only a complete export may advance the watermark, so
  // the completeness Choice is the ONE entry into the commit.
  it('only a COMPLETE export can advance a source watermark', () => {
    const { IngestAll } = syncDefinitions();
    for (const s of ['gitlab', 'confluence']) {
      const into = Object.entries(IngestAll!.States).filter(([, st]) => JSON.stringify(st).includes(`"CommitSource-${s}"`));
      expect(into.map(([name]) => name)).toEqual([`ExportWasComplete?-${s}`]);
      const gate = IngestAll!.States[`ExportWasComplete?-${s}`]!;
      expect(JSON.stringify(gate.Choices)).toContain(`"Variable":"$.sources[${s === 'gitlab' ? 0 : 1}].export.exportComplete"`);
      expect(JSON.stringify(gate.Choices)).toContain('"BooleanEquals":true');
      expect(gate.Default).toBe(`ReleaseLock-${s}`);
      // A COMPLETE job must also report zero failed documents, behind a presence guard.
      const verdict = JSON.stringify(IngestAll!.States[`IngestionDone?-${s}`]!.Choices);
      expect(verdict).toContain('NumberOfDocumentsFailed');
      expect(verdict).toContain('"NumericEquals":0');
    }
    // The statistic is never dereferenced in a resultSelector (a missing path is States.Runtime).
    expect(JSON.stringify(IngestAll)).not.toContain('IngestionJob.Statistics');
  });

  // Design 69 v5.3 section 3 (D17): 1 lock item per source, 2 owner kinds. Every exporter call of
  // a machine names its owner as the kind plus the execution name, so the lock records a real run
  // and a release or commit can only remove that run's own hold.
  it('every lock owner is export# or ingest# plus the execution name', () => {
    const owners: Record<string, string> = {
      ExportAll: "States.Format('export#{}', $$.Execution.Name)",
      IngestAll: "States.Format('ingest#{}', $$.Execution.Name)",
    };
    for (const [machine, def] of Object.entries(syncDefinitions())) {
      // An exporter call is any payload with an `action` (section 5.2): a Task's Parameters, or the
      // ItemSelector of the batch Map, whose Task forwards it as is.
      const exporterCalls = allStates(def).filter(([, st]) =>
        ((st.ItemSelector ?? st.Parameters) as Record<string, unknown> | undefined)?.action !== undefined);
      expect(exporterCalls.length, machine).toBe(machine === 'ExportAll' ? 2 * 6 : 2 * 5);
      for (const [name, st] of exporterCalls) {
        const params = (st.ItemSelector ?? st.Parameters) as Record<string, unknown>;
        expect(params['owner.$'], `${machine} ${name}`).toBe(owners[machine]);
      }
    }
  });

  // D27: a source whose lock another run holds is skipped. The skipping run never held the lock,
  // so it must neither index the source nor release the other run's hold, and it sends no email.
  it('a skipped source neither indexes nor releases', () => {
    const { ExportAll, IngestAll } = syncDefinitions();
    const held = (state: string) => (state.startsWith('AddLock-') ? { acquired: false, heldBy: 'other#run' } : {});
    const exportRun = simulate(ExportAll!, ({ state }) => held(state));
    expect(exportRun.calls.map((c) => c.state).filter((s) => !s.startsWith('AddLock-'))).toEqual([]);
    const input = { version: 2, sources: ['gitlab', 'confluence'].map((source) => ({
      source, outcome: 'ok', export: { exportComplete: true, snapshotCapturedAt: '2026-11-19T03:00:04Z', quarantined: 0, stale: 0 },
    })) };
    const ingestRun = simulate(IngestAll!, ({ state }) => held(state), { input });
    expect(ingestRun.calls.map((c) => c.state).filter((s) => !s.startsWith('AddLock-'))).toEqual([]);
    expect((ingestRun.output as { results: unknown[] }).results)
      .toEqual([{ source: 'gitlab', outcome: 'skipped' }, { source: 'confluence', outcome: 'skipped' }]);
  });

  // D-70 (ticket 49): the machines write no DynamoDB item themselves - no watermark, no lock. The
  // engine in each exporter is the only writer of its source record.
  it('no machine writes DynamoDB', () => {
    const text = JSON.stringify(syncDefinitions());
    expect(text).not.toMatch(/dynamodb:/i);
    expect(text).not.toContain('source#');
    expect(text).not.toContain('lock#');
  });

  // The property that makes handing a lapsed lock to another execution SAFE rather than merely
  // convenient: the lock outlives the writer. If a lock could expire while its owner's Lambda
  // was still running, an expired owner would keep writing after ownership transferred.
  it('a source lease outlives the exporter that holds it', () => {
    const exporters = Object.values(
      configuredTemplate().findResources('AWS::Lambda::Function'),
    ).filter((fn) => {
      const handler = (fn as { Properties?: { Handler?: string } }).Properties?.Handler ?? '';
      return handler.endsWith('_export.handler.lambda_handler');
    }) as Array<{ Properties: { Timeout: number; Environment: { Variables: Record<string, string> } } }>;

    expect(exporters).toHaveLength(2);
    for (const fn of exporters) {
      const leaseSeconds = Number(fn.Properties.Environment.Variables.SOURCE_LEASE_SECONDS);
      expect(leaseSeconds).toBeGreaterThan(fn.Properties.Timeout);
      // Not a marginal gap - the writer is long dead before its lease can lapse.
      expect(leaseSeconds).toBeGreaterThanOrEqual(fn.Properties.Timeout * 10);
      expect(fn.Properties.Environment.Variables.SOURCE_NAME).toMatch(/^(gitlab|confluence)$/);
      expect(fn.Properties.Environment.Variables.CONTROL_TABLE_NAME).toBeDefined();
    }
  });

  // A batch call may have run even when Step Functions reports a Lambda service error, so no
  // Lambda service retry may restart it (design 69 section 4.2). Only a refused call - reserved
  // concurrency 1 refused it, so it never ran - is retried.
  it('an export batch is retried only when the exporter refused it', () => {
    const { ExportAll } = syncDefinitions();
    const batches = allStates(ExportAll!).filter(([name]) => name.startsWith('ExportBatch-'));
    expect(batches.map(([name]) => name).sort()).toEqual(['ExportBatch-confluence', 'ExportBatch-gitlab']);
    for (const [name, st] of batches) {
      expect(st.Retry!.map((r) => r.ErrorEquals), name).toEqual([['Lambda.TooManyRequestsException']]);
    }
    const reserved = Object.values(configuredTemplate().findResources('AWS::Lambda::Function'))
      .filter((fn) => String(fn.Properties?.Handler).endsWith('_export.handler.lambda_handler'))
      .map((fn) => fn.Properties.ReservedConcurrentExecutions);
    expect(reserved).toEqual([1, 1]); // D20: a 2nd call to a running exporter is refused
  });

  // The control table also holds the urgent-withdrawal pause. Since D-70 (ticket 49) the engine,
  // running in each exporter, is the only writer of its OWN source record (`lock#<source>` and
  // `source#<source>`), and nothing else: a blanket table grant would let an exporter bug clear an
  // operator's pause or write the other source's watermark.
  it('exporters can write only their own source record on the control table', () => {
    const policies = Object.values(configuredTemplate().findResources('AWS::IAM::Policy'));
    const leaseStatements = policies.flatMap((policy) => {
      const statements = (policy as { Properties?: { PolicyDocument?: { Statement?: unknown[] } } })
        .Properties?.PolicyDocument?.Statement ?? [];
      return statements.filter((st) => JSON.stringify(st).includes('dynamodb:DeleteItem'));
    });

    const scoped = leaseStatements.filter((st) => JSON.stringify(st).includes('LeadingKeys'));
    expect(scoped.length).toBeGreaterThanOrEqual(2); // one per exporter

    // Each exporter gets its OWN key, never a wildcard. A shared `lock#*` would let either
    // exporter take, forge or delete the other source's lease - defeating across sources the
    // mutual exclusion the lease provides within one.
    const keys = scoped.map((st) => JSON.stringify(st));
    for (const [own, other] of [['gitlab', 'confluence'], ['confluence', 'gitlab']]) {
      const mine = keys.filter((t) => t.includes(`lock#${own}`));
      expect(mine.length).toBe(1);
      expect(mine[0]).toContain(`source#${own}`);
      expect(mine[0]).not.toContain(`#${other}`);
    }
    for (const text of keys) {
      expect(text).not.toContain('lock#*');
      expect(text).not.toContain('source#*');
      // ForAllValues is true when the request carries no values at all; Null closes that on Allow.
      expect(text).toContain('Null');
      // Never the pause item.
      expect(text).not.toContain('"pause"');
    }
  });
});
