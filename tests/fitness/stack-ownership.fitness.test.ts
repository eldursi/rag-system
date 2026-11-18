// Fitness test file: enforces ADR-0016/0017 stack ownership - evidence resources live in
// IngestionStack, serving resources live in RetrievalStack, and neither drifts into the other.
import { describe, it, expect } from 'vitest';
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
  // one-way-door chunking choice (docs/11 D2) and delete propagation (invariant #10).
  it('IngestionStack has one single-prefix data source per indexed prefix', () => {
    template.resourceCountIs('AWS::Bedrock::DataSource', 2);
    for (const prefix of ['gitlab/', 'confluence/']) {
      template.hasResourceProperties('AWS::Bedrock::DataSource', {
        DataDeletionPolicy: 'DELETE',
        DataSourceConfiguration: Match.objectLike({
          Type: 'S3',
          S3Configuration: Match.objectLike({ InclusionPrefixes: [prefix] }),
        }),
        VectorIngestionConfiguration: Match.objectLike({
          ChunkingConfiguration: Match.objectLike({
            ChunkingStrategy: 'FIXED_SIZE',
            FixedSizeChunkingConfiguration: { MaxTokens: 512, OverlapPercentage: 20 },
          }),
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
    // At least the two text-export DLQs. A lower bound, not an exact count: the sync workflow's
    // EventBridge target needs its own dead-letter queue, and an exact assertion here would make
    // adding required failure-handling a test failure rather than an improvement.
    expect(Object.keys(template.findResources('AWS::SQS::Queue')).length).toBeGreaterThanOrEqual(2);
    template.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'confluence_export.handler.lambda_handler',
      Environment: Match.objectLike({ Variables: Match.objectLike({ CAPTURE_ATTACHMENTS: 'false' }) }),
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
          throw new Error(`RetrievalStack policy ${id} grants AgenticRetrieveStream - wrong engine`);
        }
      }
    }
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
  it('threads numberOfResults / suppressDeprecated / generationPromptTemplate context into the query Lambda', () => {
    const app2 = new App({
      context: { numberOfResults: '20', suppressDeprecated: 'false', generationPromptTemplate: 'off' },
    });
    const ing = buildIngestionStack(app2, false);
    const ret = Template.fromStack(buildRetrievalStack(app2, ing, false));
    ret.hasResourceProperties('AWS::Lambda::Function', {
      Environment: Match.objectLike({
        Variables: Match.objectLike({
          NUMBER_OF_RESULTS: '20',
          SUPPRESS_DEPRECATED: 'false',
          GENERATION_PROMPT_TEMPLATE: 'off',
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

  // Verifies sync ownership (docs/11 Part 2): with no exporter configured there is NO state
  // machine; with exporters configured the Standard workflow exists as the ONE sync owner -
  // exporter Lambdas run with TRIGGER_INGESTION=false and their schedules stay disabled.
  it('the Step Functions workflow is the single sync owner when exporters are configured', () => {
    template.resourceCountIs('AWS::StepFunctions::StateMachine', 0); // unconfigured default

    const configured = Template.fromStack(
      buildIngestionStack(
        new App({ context: { gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' } }),
        false,
      ),
    );
    configured.resourceCountIs('AWS::StepFunctions::StateMachine', 1);
    configured.hasResourceProperties('AWS::StepFunctions::StateMachine', {
      StateMachineType: 'STANDARD', // Express's 5-min cap cannot cover ingestion polling (ADR-0016)
    });
    configured.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'gitlab_export.handler.lambda_handler',
      Environment: Match.objectLike({ Variables: Match.objectLike({ TRIGGER_INGESTION: 'false' }) }),
    });
    configured.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'confluence_export.handler.lambda_handler',
      Environment: Match.objectLike({ Variables: Match.objectLike({ TRIGGER_INGESTION: 'false' }) }),
    });
    // P6a: only the job started by this branch can advance its source watermark. A conflict fails
    // the workflow (no AttachLatestJob fallback), and COMPLETE with any document failure cannot
    // flow to the engine commit (D-70: CommitSource replaces the workflow's own MarkFresh PutItem).
    const definition = JSON.stringify(configured.toJSON());
    expect(definition).toContain('CommitSource-gitlab');
    expect(definition).toContain('CommitSource-confluence');
    expect(definition).toContain('NumberOfDocumentsFailed');
    // A COMPLETE job with a MISSING failure statistic must not be read as a clean zero. The
    // presence guard is what makes that fall through to the failure rule instead.
    expect(definition).toContain('IsPresent');
    // And the statistic must not be dereferenced in the resultSelector, where a missing path is an
    // uncatchable States.Runtime error rather than a Choice that simply does not match.
    expect(definition).not.toContain('IngestionJob.Statistics');
    expect(definition).toContain('NumericEquals\\\":0');
    expect(definition).not.toContain('AttachLatestJob');
  });

  // F3: a COMPLETE ingestion job with zero document failures proves Bedrock indexed what was in
  // S3 - NOT that S3 holds the whole source. When the exporter preserved a file it could not read
  // (H1), re-indexing that retained old body must not renew the watermark, or repeated failures
  // keep stale evidence looking fresh past the 28-hour limit (D-26).
  it('only a COMPLETE export can advance a source watermark', () => {
    const configured = Template.fromStack(
      buildIngestionStack(
        new App({ context: { gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' } }),
        false,
      ),
    );
    const machine = Object.values(
      configured.findResources('AWS::StepFunctions::StateMachine'),
    )[0] as { Properties: { DefinitionString: unknown } };

    // The definition is a Fn::Join of literal chunks and Refs; flattening the literals back into
    // one string lets us assert on the real state graph rather than on escaped template JSON.
    const flatten = (node: unknown): string => {
      if (typeof node === 'string') return node;
      if (Array.isArray(node)) return node.map(flatten).join('');
      if (node && typeof node === 'object') {
        const join = (node as Record<string, unknown>)['Fn::Join'];
        if (Array.isArray(join)) return flatten(join[1]);
        return ''; // a Ref/GetAtt placeholder - not part of the control flow we assert on
      }
      return '';
    };
    const definition = flatten(machine.Properties.DefinitionString).replace(/\s+/g, '');

    for (const branch of ['gitlab', 'confluence']) {
      // The ingestion verdict hands off to the completeness gate, never straight to the commit.
      expect(definition).toContain(`"Next":"ExportComplete-${branch}"`);
      expect(definition).toContain(`"ExportComplete-${branch}":{"Type":"Choice"`);
      expect(definition).toContain(`"Variable":"$.${branch}Export.exportComplete"`);
      expect(definition).toContain('"BooleanEquals":true');

      // The gate is the ONE entry point: exactly one transition into the commit exists.
      const intoCommit = definition.split(`"Next":"CommitSource-${branch}"`).length - 1;
      expect(intoCommit).toBe(1);

      // An incomplete export alerts and continues to the next branch. It must not be a Fail -
      // one source's unreadable file cannot starve the other source of its own verified snapshot.
      const incomplete = definition.slice(definition.indexOf(`"NotifyIncomplete-${branch}":{`));
      const state = incomplete.slice(0, incomplete.indexOf('}}') + 2);
      expect(state).toContain('sns:publish'); // alerts ops
      expect(state).toContain('"Next":'); // ...and hands on rather than ending the execution
      expect(state).not.toContain('"Type":"Fail"');
    }
  });

  // F4: overlap protection used to begin at StartIngestionJob - after the exporter had already
  // written S3 objects, exact rows and the manifest. A manual run racing the nightly could let an
  // OLDER export land last and overwrite newer evidence, and Bedrock's ConflictException cannot
  // undo writes that already happened. Each source is now leased before the first mutation and
  // held through indexing.
  it('each source is leased before export and released only after the watermark decision', () => {
    const configured = Template.fromStack(
      buildIngestionStack(
        new App({ context: { gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' } }),
        false,
      ),
    );
    const machine = Object.values(
      configured.findResources('AWS::StepFunctions::StateMachine'),
    )[0] as { Properties: { DefinitionString: unknown } };
    const flatten = (node: unknown): string => {
      if (typeof node === 'string') return node;
      if (Array.isArray(node)) return node.map(flatten).join('');
      if (node && typeof node === 'object') {
        const join = (node as Record<string, unknown>)['Fn::Join'];
        if (Array.isArray(join)) return flatten(join[1]);
        return '';
      }
      return '';
    };
    const definition = flatten(machine.Properties.DefinitionString).replace(/\s+/g, '');

    for (const branch of ['gitlab', 'confluence']) {
      // The exporter is told which execution it acts for, so the lease records a real owner.
      expect(definition).toContain('"owner.$":"$$.Execution.Name"');

      // Contention is decided on a RETURNED FIELD, not on a Lambda error name. AWS documents that
      // unhandled Lambda errors "were historically reported only as Lambda.Unknown", so an
      // ErrorEquals match on a Python exception class name would be runtime-dependent; a Choice is
      // not. Guard against anyone reintroducing the error-name form.
      expect(definition).not.toContain('"ErrorEquals":["SourceLocked"]');
      expect(definition).toContain(`"SourceOwned-${branch}":{"Type":"Choice"`);
      expect(definition).toContain(`"Variable":"$.${branch}Export.sourceLocked"`);
      expect(definition).toContain(`"Next":"NotifyConflict-${branch}"`);

      // A contended run must not start an ingestion job at all.
      const owned = definition.slice(definition.indexOf(`"SourceOwned-${branch}":{`));
      const ownedState = owned.slice(0, owned.indexOf('}}') + 2);
      expect(ownedState).toContain(`"Default":"StartIngestionJob-${branch}"`);
      const exportState = definition.slice(definition.indexOf(`"Export-${branch}":{`));
      expect(exportState).toContain(`"Next":"SourceOwned-${branch}"`);

      // Skipping a contended branch must neither index nor mark fresh, and must NOT release the
      // lease the other execution is holding.
      const conflict = definition.slice(definition.indexOf(`"NotifyConflict-${branch}":{`));
      const conflictState = conflict.slice(0, conflict.indexOf('}}') + 2);
      expect(conflictState).not.toContain('ReleaseLock');
      expect(conflictState).not.toContain('CommitSource');

      // D-70: the lease ends through the ENGINE, never a workflow DynamoDB task. The commit and
      // the release both carry this execution's name, which the engine checks against the lease
      // owner, so an expired run can never strip the lease from whoever took over.
      expect(definition).toContain(`"ReleaseLock-${branch}"`);
      expect(definition).toContain(`"ReleaseLockOnFailure-${branch}"`);
      expect(definition).toContain('{"action":"release","owner.$":"$$.Execution.Name"}');
      expect(definition).toContain(
        `{"action":"commit","owner.$":"$$.Execution.Name","export.$":"$.${branch}Export","jobId.$":"$.${branch}Job.JobId"}`,
      );

      // The verified path commits (watermark + lease release in one transaction), then publishes
      // its heartbeat, so a failed commit cannot mask stale state. The withheld path releases.
      const committed = definition.slice(definition.indexOf(`"CommitSource-${branch}":{`));
      expect(committed.slice(0, committed.indexOf('"Next"') + 40)).toContain(`"Next":"PublishWatermark-${branch}"`);
      const incomplete = definition.slice(definition.indexOf(`"NotifyIncomplete-${branch}":{`));
      expect(incomplete.slice(0, incomplete.indexOf('}}'))).toContain(`ReleaseLock-${branch}`);
    }

    // D-70 (ticket 49): the workflow writes no DynamoDB item itself - no watermark, no lease.
    expect(definition).not.toMatch(/dynamodb:/i);
    expect(definition).not.toContain('source#');
    expect(definition).not.toContain('lock#');
  });

  // The property that makes handing a lapsed lease to another execution SAFE rather than merely
  // convenient: the lease outlives the writer. If a lease could expire while its owner's Lambda
  // was still running, an expired owner would keep writing after ownership transferred - exactly
  // the lost update F4 describes.
  it('a source lease outlives the exporter that holds it', () => {
    const configured = Template.fromStack(
      buildIngestionStack(
        new App({ context: { gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' } }),
        false,
      ),
    );
    const exporters = Object.values(
      configured.findResources('AWS::Lambda::Function'),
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

  // An export is not safely retriable at the task level. CDK retries Lambda service exceptions by
  // default, and Lambda.ClientExecutionTimeoutException means the SDK stopped waiting while the
  // function is STILL RUNNING - so a retry starts a second exporter on the same source, carrying
  // the same execution name. That is the lost update the lease exists to prevent, wearing the
  // owner's name.
  it('the export task is never retried, so two exporters cannot run on one source', () => {
    const configured = Template.fromStack(
      buildIngestionStack(
        new App({ context: { gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' } }),
        false,
      ),
    );
    const machine = Object.values(
      configured.findResources('AWS::StepFunctions::StateMachine'),
    )[0] as { Properties: { DefinitionString: unknown } };
    const flatten = (node: unknown): string => {
      if (typeof node === 'string') return node;
      if (Array.isArray(node)) return node.map(flatten).join('');
      if (node && typeof node === 'object') {
        const join = (node as Record<string, unknown>)['Fn::Join'];
        if (Array.isArray(join)) return flatten(join[1]);
        return '';
      }
      return '';
    };
    const definition = flatten(machine.Properties.DefinitionString).replace(/\s+/g, '');

    for (const branch of ['gitlab', 'confluence']) {
      const exportState = definition.slice(definition.indexOf(`"Export-${branch}":{`));
      const state = exportState.slice(0, exportState.indexOf(`"Next":"SourceOwned-${branch}"`) + 40);
      expect(state).not.toContain('"Retry"');
      expect(state).not.toContain('Lambda.ClientExecutionTimeoutException');
    }
  });

  // The control table also holds the urgent-withdrawal pause. Since D-70 (ticket 49) the engine,
  // running in each exporter, is the only writer of its OWN source record (`lock#<source>` and
  // `source#<source>`), and nothing else: a blanket table grant would let an exporter bug clear an
  // operator's pause or write the other source's watermark.
  it('exporters can write only their own source record on the control table', () => {
    const configured = Template.fromStack(
      buildIngestionStack(
        new App({ context: { gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' } }),
        false,
      ),
    );
    const policies = Object.values(configured.findResources('AWS::IAM::Policy'));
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
