// IngestionStack (ADR-0016/0017), synthesized as `RagIngestionStack` (D-21): owns the evidence -
// corpus bucket, GitLab export, exact-lookup table, the S3 Vectors Knowledge Base + data source,
// and the 2 Standard Step Functions sync machines (design 69 v5.3 Shape C, D-133): ExportAll exports
// every source in parallel, then starts IngestAll, which runs 1 ingestion job at a time. Fresh
// resources by design (ADR-0016): nothing was migrated out of the legacy RagStack (deleted, D-109).
//
// Cross-stack surface - exactly what buildRetrievalStack() passes: knowledgeBaseId, exactTable,
// freshnessTable, freshnessSources, the shared opsTopic, and for hybrid search (D-180) vectorIndexArn
// and embeddingModelArn. `dataSourceId` is NOT part of it: it is
// ingestion-internal, consumed by IngestAll. RetrievalStack must not reach deeper.
import { App, ArnFormat, Duration, Stack, RemovalPolicy, type StackProps } from 'aws-cdk-lib';
import { Effect, ManagedPolicy, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { StateMachine } from 'aws-cdk-lib/aws-stepfunctions';
import { Table, AttributeType, BillingMode } from 'aws-cdk-lib/aws-dynamodb';
import { Bucket, BlockPublicAccess, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { BucketDeployment, Source } from 'aws-cdk-lib/aws-s3-deployment';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { Topic, type ITopic } from 'aws-cdk-lib/aws-sns';
import { EmailSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import type { Construct } from 'constructs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { S3VectorsKbConstruct } from './constructs/s3-vectors-kb-construct.js';
import { IngestionConstruct } from './constructs/ingestion-construct.js';
import { ConfluenceIngestionConstruct } from './constructs/confluence-ingestion-construct.js';
import { ExportAll } from './constructs/export-all-construct.js';
import { IngestAllConstruct, type SyncBranch } from './constructs/ingest-all-construct.js';
import { SOURCE_LOCK } from './constructs/sync-timing.js';
import { CONFLUENCE_PREFIX, CORPUS_PREFIX, ENV, INDEXED_PREFIXES, parseCsv } from './config.js';
import { assertEuWest1 } from './region.js';

const SAMPLE_CORPUS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'sample-corpus');

export interface IngestionStackProps extends StackProps {
  // dev default is DESTROY; prod passes RETAIN so the corpus/index survive a stack replacement.
  readonly removalPolicy?: RemovalPolicy;
  readonly allowedProjects?: readonly string[];
  readonly gitlabBaseUrl?: string;
  // Seed sample-corpus/ so a dev KB has content without GitLab. Defaults to true only in dev
  // (DESTROY) with no real projects configured - never auto-seed a prod corpus.
  readonly seedSampleCorpus?: boolean;
}

export class IngestionStack extends Stack {
  readonly knowledgeBaseId: string;
  // Hybrid search (D-180): the index the query Lambda queries and the KB's embedding model.
  readonly vectorIndexArn: string;
  readonly embeddingModelArn: string;
  readonly gitlabDataSourceId: string;
  readonly confluenceDataSourceId: string;
  readonly exactTable: Table;
  readonly freshnessTable: Table;
  readonly freshnessSources: readonly string[];
  // The one shared ops-alerts topic (D-76). RetrievalStack imports it so its API/Lambda alarms
  // land in the same place as the exporter and sync-failure alarms. Separate from cost.
  readonly opsTopic: ITopic;

  constructor(scope: Construct, id: string, props?: IngestionStackProps) {
    super(scope, id, props);
    assertEuWest1(this);
    const removalPolicy = props?.removalPolicy ?? RemovalPolicy.DESTROY;
    const allowedProjects = parseCsv(props?.allowedProjects ?? this.node.tryGetContext('gitlabProjects'));

    // One ops-alerts topic for the whole system, created here (the lower stack in the one-way
    // dependency) and shared to RetrievalStack. A deployment-configured operator email becomes
    // an SNS subscription; delivery still requires AWS's email confirmation.
    this.opsTopic = new Topic(this, 'OpsAlerts', { displayName: 'rag-ops-alerts' });
    const opsAlertEmail = this.node.tryGetContext('opsAlertEmail');
    if (opsAlertEmail !== undefined) {
      if (typeof opsAlertEmail !== 'string' || opsAlertEmail.trim() === '') {
        throw new Error('opsAlertEmail context must be a non-empty email address');
      }
      this.opsTopic.addSubscription(new EmailSubscription(opsAlertEmail));
    }

    // The S3 corpus spine: ingestion writes here, the KB's S3 data source reads here.
    const corpusBucket = new Bucket(this, 'CorpusBucket', {
      encryption: BucketEncryption.S3_MANAGED,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      // Review L2 (D-105): versioning keeps the previous sync manifest under ingestion-state/, so a
      // lost or overwritten manifest cannot strand orphans. Old versions expire after 30 days.
      versioned: true,
      lifecycleRules: [{ noncurrentVersionExpiration: Duration.days(30) }],
      removalPolicy,
      autoDeleteObjects: removalPolicy === RemovalPolicy.DESTROY, // dev only; never empties a RETAIN bucket
    });

    // Exact-lookup index (DynamoExactLookup). Composite key value `kind#value` stored under 'pk'.
    this.exactTable = new Table(this, 'ExactIndexTable', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      removalPolicy,
    });
    // Source freshness and the latched all-query withdrawal pause are evidence controls, so they
    // live with the corpus. RetrievalStack imports this narrow surface; the workflow writes only
    // verified completion records and QueryApi reads them before every answer path.
    // D-115: point-in-time recovery in production only (RETAIN), because the pause and the
    // watermarks cannot be rebuilt from the sources. Dev tables are disposable.
    this.freshnessTable = new Table(this, 'FreshnessTable', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: removalPolicy === RemovalPolicy.RETAIN },
      removalPolicy,
    });

    const kb = new S3VectorsKbConstruct(this, 'S3VectorsKb', {
      knowledgeBaseName: 'rag-s3v-kb',
      corpusBucket,
      inclusionPrefixes: [...INDEXED_PREFIXES],
      removalPolicy,
      opsTopic: this.opsTopic, // KB per-document ingestion-failure alarm
    });
    this.knowledgeBaseId = kb.knowledgeBaseId;
    this.vectorIndexArn = kb.indexArn;
    this.embeddingModelArn = kb.embeddingModelArn;
    this.gitlabDataSourceId = kb.dataSourceIds[CORPUS_PREFIX];
    this.confluenceDataSourceId = kb.dataSourceIds[CONFLUENCE_PREFIX];

    // Dev convenience: seed the fake sample corpus so a dev KB has content without a live GitLab.
    // Dev only, and only while no real projects are configured.
    if (props?.seedSampleCorpus ?? (removalPolicy === RemovalPolicy.DESTROY && allowedProjects.length === 0)) {
      new BucketDeployment(this, 'SeedCorpus', {
        sources: [Source.asset(SAMPLE_CORPUS_DIR)],
        destinationBucket: corpusBucket,
        destinationKeyPrefix: `${CORPUS_PREFIX}meridian/handbook`,
        prune: false,
        retainOnDelete: false,
      });
    }

    // GitLab token for ingestion - new secret owned by THIS stack (ADR-0016): populated
    // manually by the owner, manual rotation.
    const gitlabToken = new Secret(this, 'GitlabToken', {
      description: 'GitLab personal access token (read_api) for the export Lambda (IngestionStack)',
      // Populated by hand from a source owner, so losing it costs a conversation with GitLab admins,
      // not a re-sync. It follows the same removalPolicy as every other stateful resource here.
      removalPolicy,
    });

    // Sync ownership (D-13, design 69 D17): when ANY exporter is configured, the 2 sync machines are
    // the ONE sync owner - ExportAll runs the exporters, IngestAll starts the ingestion jobs. The
    // exporters start no job. Nothing else invokes an exporter.
    const allowedSpaces = parseCsv(this.node.tryGetContext('confluenceSpaces'));
    const workflowActive = allowedProjects.length > 0 || allowedSpaces.length > 0;
    this.freshnessSources = [
      ...(allowedProjects.length > 0 ? ['gitlab'] : []),
      ...(allowedSpaces.length > 0 ? ['confluence'] : []),
    ];

    const gitlabIngestion = new IngestionConstruct(this, 'Ingestion', {
      corpusBucket,
      exactTable: this.exactTable,
      gitlabTokenSecret: gitlabToken,
      gitlabBaseUrl: props?.gitlabBaseUrl ?? this.node.tryGetContext('gitlabBaseUrl') ?? 'https://gitlab.com',
      allowedProjects,
      opsTopic: this.opsTopic,
      // Design 69 section 3: 1 lock item per source; each machine adds and removes its own hold.
      controlTable: this.freshnessTable,
      leaseSeconds: SOURCE_LOCK.toSeconds(),
    });

    // Confluence page text is indexed under confluence/.
    const confluenceSecret = new Secret(this, 'ConfluenceToken', {
      description: 'Confluence Cloud credentials JSON {"email","token"} for the export Lambda (IngestionStack)',
      removalPolicy,
    });
    const confluenceIngestion = new ConfluenceIngestionConstruct(this, 'ConfluenceIngestion', {
      corpusBucket,
      confluenceSecret,
      confluenceBaseUrl: this.node.tryGetContext('confluenceBaseUrl') ?? 'https://example.atlassian.net',
      allowedSpaces,
      opsTopic: this.opsTopic,
      // Design 69 section 3: 1 lock item per source; each machine adds and removes its own hold.
      controlTable: this.freshnessTable,
      leaseSeconds: SOURCE_LOCK.toSeconds(),
    });

    // The 2 sync machines (design 69 v5.3, slice 69e): ExportAll on the schedule exports every
    // configured source in parallel, then starts IngestAll with the same execution name, which runs
    // 1 ingestion job at a time, commits and publishes the heartbeat. Created only with an enabled
    // source. IngestAll owns the freshness ALARMS (D-40): with no configured source there is no sync,
    // no watermark and nothing to alarm on; every answer then reports `index.stale = true` (D-75).
    if (workflowActive) {
      const branches: SyncBranch[] = [];
      if (allowedProjects.length > 0) {
        branches.push({ name: 'gitlab', exportFn: gitlabIngestion.fn, dataSourceId: this.gitlabDataSourceId });
      }
      if (allowedSpaces.length > 0) {
        branches.push({ name: 'confluence', exportFn: confluenceIngestion.fn, dataSourceId: this.confluenceDataSourceId });
      }
      const ingestAll = new IngestAllConstruct(this, 'IngestAll', {
        knowledgeBaseId: kb.knowledgeBaseId,
        branches,
        opsTopic: this.opsTopic, // one shared ops topic - no second topic in this stack
      });
      const exportAll = new ExportAll(this, 'ExportAll', {
        branches: branches.map((b) => ({ source: b.name, exportFn: b.exportFn })),
        topic: this.opsTopic,
        ingestAll: ingestAll.stateMachine,
      });
      denyRedrive(this, [exportAll.stateMachine, ingestAll.stateMachine]);
    }
  }
}

// Design 69 D25: a redrive resets the machine timeout to 0 (AWS, `redrive-executions.html`), which
// breaks the lock proof (a hold lasts at most 1 machine timeout, section 6.2). Step Functions has no
// resource-based policy, so the deny is a managed policy that the deployer attaches to operator
// roles (DEPLOYER.md). RedriveExecution is authorized on the execution ARN.
function denyRedrive(stack: Stack, machines: readonly StateMachine[]): void {
  new ManagedPolicy(stack, 'SyncNoRedrive', {
    description: 'Attach to every operator role - redrive of the RAG sync machines is not allowed (design 69 D25)',
    statements: [new PolicyStatement({
      effect: Effect.DENY,
      actions: ['states:RedriveExecution'],
      resources: machines.map((m) => stack.formatArn({
        service: 'states', resource: 'execution', resourceName: `${m.stateMachineName}:*`, arnFormat: ArnFormat.COLON_RESOURCE_NAME,
      })),
    })],
  });
}

// Kept separate from buildApp() so tests can build ONLY this stack cheaply.
export function buildIngestionStack(app: App, isProd: boolean): IngestionStack {
  // Stack NAME is namespaced 'Rag*' so it coexists with the separate project-agent stacks in the
  // SAME shared AWS account (284455008985/eu-west-1) without colliding on the generic 'IngestionStack'
  // name project-agent already owns live. rag-system and project-agent are independent projects that
  // happen to share the account (decision-log D-21). Class name stays IngestionStack (internal).
  return new IngestionStack(app, 'RagIngestionStack', {
    env: ENV,
    terminationProtection: isProd,
    removalPolicy: isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
  });
}
