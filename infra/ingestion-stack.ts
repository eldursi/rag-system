// IngestionStack (ADR-0016/0017), synthesized as `RagIngestionStack` (D-21): owns the evidence -
// corpus bucket, GitLab export, exact-lookup table, the S3 Vectors Knowledge Base + data source,
// and the Standard Step Functions sync workflow (export -> StartIngestionJob -> poll). Fresh
// resources by design (docs/11 D1): nothing is migrated out of the legacy RagStack, which keeps
// serving until cutover.
//
// Cross-stack surface - exactly what buildRetrievalStack() passes: knowledgeBaseId, exactTable,
// freshnessTable, freshnessSources and the shared opsTopic. `dataSourceId` is NOT part of it: it is
// ingestion-internal, consumed by the sync workflow. RetrievalStack must not reach deeper.
import { App, Stack, RemovalPolicy, Token, type StackProps } from 'aws-cdk-lib';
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
import { AttachmentExtractConstruct } from './constructs/attachment-extract-construct.js';
import { SyncWorkflowConstruct, SOURCE_LEASE_SECONDS, type SyncBranch } from './constructs/sync-workflow-construct.js';
import { CORPUS_PREFIX, INDEXED_PREFIXES, parseBoolean, parseCsv } from './config.js';

const SAMPLE_CORPUS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'sample-corpus');

export interface IngestionStackProps extends StackProps {
  // dev default is DESTROY; prod passes RETAIN so the corpus/index survive a stack replacement.
  readonly removalPolicy?: RemovalPolicy;
  readonly allowedProjects?: readonly string[];
  readonly gitlabBaseUrl?: string;
  // Binary attachment capture stays off for the text-only trial unless explicitly enabled.
  readonly captureAttachments?: boolean;
  // Seed sample-corpus/ so a dev KB has content without GitLab. Defaults to true only in dev
  // (DESTROY) with no real projects configured - never auto-seed a prod corpus.
  readonly seedSampleCorpus?: boolean;
}

export class IngestionStack extends Stack {
  readonly knowledgeBaseId: string;
  readonly gitlabDataSourceId: string;
  readonly confluenceDataSourceId: string;
  readonly exactTable: Table;
  readonly freshnessTable: Table;
  readonly freshnessSources: readonly string[];
  // The one shared ops-alerts topic (design Part 4). RetrievalStack imports it so its API/Lambda
  // alarms land in the same place as the ingestion DLQ / sync-failure alarms. Separate from cost.
  readonly opsTopic: ITopic;

  constructor(scope: Construct, id: string, props?: IngestionStackProps) {
    super(scope, id, props);
    if (!Token.isUnresolved(this.region) && this.region !== 'eu-west-1') {
      throw new Error(`RagIngestionStack must deploy to eu-west-1 (invariant #1); got ${this.region}`);
    }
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
    this.freshnessTable = new Table(this, 'FreshnessTable', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      removalPolicy,
    });

    const kb = new S3VectorsKbConstruct(this, 'S3VectorsKb', {
      knowledgeBaseName: 'rag-s3v-kb',
      corpusBucket,
      inclusionPrefixes: [...INDEXED_PREFIXES],
      removalPolicy,
      opsTopic: this.opsTopic, // KB per-document ingestion-failure alarm (improvement #1)
    });
    this.knowledgeBaseId = kb.knowledgeBaseId;
    this.gitlabDataSourceId = kb.dataSourceIds[CORPUS_PREFIX];
    this.confluenceDataSourceId = kb.dataSourceIds['confluence/'];

    // Dev convenience: seed the fake sample corpus so a dev KB has content without a live GitLab.
    // Same rules as RagStack: dev only, and only while no real projects are configured.
    if (props?.seedSampleCorpus ?? (removalPolicy === RemovalPolicy.DESTROY && allowedProjects.length === 0)) {
      new BucketDeployment(this, 'SeedCorpus', {
        sources: [Source.asset(SAMPLE_CORPUS_DIR)],
        destinationBucket: corpusBucket,
        destinationKeyPrefix: `${CORPUS_PREFIX}meridian/handbook`,
        prune: false,
        retainOnDelete: false,
      });
    }

    // GitLab token for ingestion - new secret owned by THIS stack (docs/11 Part 1): populated
    // manually by the owner, manual rotation. The RagStack secret is not shared or migrated.
    const gitlabToken = new Secret(this, 'GitlabToken', {
      description: 'GitLab personal access token (read_repository) for the export Lambda (IngestionStack)',
      // Populated by hand from a source owner, so losing it costs a conversation with GitLab admins,
      // not a re-sync. It follows the same removalPolicy as every other stateful resource here.
      removalPolicy,
    });

    // Sync ownership (docs/11 Part 2): when ANY exporter is configured, the Standard Step
    // Functions workflow is the ONE sync owner - it runs the exporters and their ingestion
    // jobs, so the Lambdas' own schedules stay off and their in-Lambda trigger is disabled.
    // Unconfigured exporters keep the pre-workflow defaults (everything off anyway).
    const allowedSpaces = parseCsv(this.node.tryGetContext('confluenceSpaces'));
    const captureAttachments = parseBoolean(
      props?.captureAttachments ?? this.node.tryGetContext('captureAttachments'), false,
    );
    const workflowActive = allowedProjects.length > 0 || allowedSpaces.length > 0;
    this.freshnessSources = [
      ...(allowedProjects.length > 0 ? ['gitlab'] : []),
      ...(allowedSpaces.length > 0 ? ['confluence'] : []),
    ];

    const gitlabIngestion = new IngestionConstruct(this, 'Ingestion', {
      corpusBucket,
      exactTable: this.exactTable,
      knowledgeBaseId: kb.knowledgeBaseId,
      dataSourceId: this.gitlabDataSourceId,
      gitlabTokenSecret: gitlabToken,
      gitlabBaseUrl: props?.gitlabBaseUrl ?? this.node.tryGetContext('gitlabBaseUrl') ?? 'https://gitlab.com',
      allowedProjects,
      scheduleEnabled: false, // the workflow (or nothing) drives the export - never a second owner
      triggerIngestion: !workflowActive,
      opsTopic: this.opsTopic,
      // F4: exclusive source ownership, taken before the first write and held through indexing.
      controlTable: this.freshnessTable,
      leaseSeconds: SOURCE_LEASE_SECONDS,
    });

    // Confluence page text is indexed under confluence/. Attachment capture is deliberately OFF
    // for the text-only trial, and requires an explicit captureAttachments opt-in.
    const confluenceSecret = new Secret(this, 'ConfluenceToken', {
      description: 'Confluence Cloud credentials JSON {"email","token"} for the export Lambda (IngestionStack)',
      removalPolicy,
    });
    const confluenceIngestion = new ConfluenceIngestionConstruct(this, 'ConfluenceIngestion', {
      corpusBucket,
      knowledgeBaseId: kb.knowledgeBaseId,
      dataSourceId: this.confluenceDataSourceId,
      confluenceSecret,
      confluenceBaseUrl: this.node.tryGetContext('confluenceBaseUrl') ?? 'https://example.atlassian.net',
      allowedSpaces,
      captureAttachments,
      scheduleEnabled: false, // the workflow (or nothing) drives the export
      triggerIngestion: !workflowActive,
      opsTopic: this.opsTopic,
      // F4: exclusive source ownership, taken before the first write and held through indexing.
      controlTable: this.freshnessTable,
      leaseSeconds: SOURCE_LEASE_SECONDS,
    });

    // The Standard sync workflow: export → StartIngestionJob (deterministic ClientToken) → poll
    // the SAME job to verified terminal completion → source watermark; overlap conflicts fail and
    // alert instead of attaching to another run. Created only with an enabled source.
    //
    // It also owns the freshness ALARMS (F5), and they are only meaningful here: `freshnessTable`
    // watermarks are what RetrievalStack's 28-hour fail-closed admission reads, and that rule has
    // no operator escape hatch. With no configured source there is no sync, no watermark and
    // nothing to alarm on - answering closes on the rule alone, which is the intended behavior.
    if (workflowActive) {
      const branches: SyncBranch[] = [];
      if (allowedProjects.length > 0) {
        branches.push({ name: 'gitlab', exportFn: gitlabIngestion.fn, dataSourceId: this.gitlabDataSourceId });
      }
      if (allowedSpaces.length > 0) {
        branches.push({ name: 'confluence', exportFn: confluenceIngestion.fn, dataSourceId: this.confluenceDataSourceId });
      }
      new SyncWorkflowConstruct(this, 'SyncWorkflow', {
        knowledgeBaseId: kb.knowledgeBaseId,
        branches,
        opsTopic: this.opsTopic, // one shared ops topic - no second topic in this stack
        freshnessTable: this.freshnessTable,
      });
    }

    // BDA extraction is not provisioned for text-only operation. The later attachment slice
    // owns its configuration and cleanup semantics, after captureAttachments is opted in.
    if (captureAttachments) {
      new AttachmentExtractConstruct(this, 'AttachmentExtract', {
        corpusBucket,
        knowledgeBaseId: kb.knowledgeBaseId,
        dataSourceId: this.confluenceDataSourceId,
        bdaProfileArn: this.node.tryGetContext('bdaProfileArn'),
        bdaProjectArn: this.node.tryGetContext('bdaProjectArn'),
        opsTopic: this.opsTopic,
      });
    }
  }
}

// Kept separate from buildApp() so tests can build ONLY this stack cheaply.
export function buildIngestionStack(app: App, isProd: boolean): IngestionStack {
  // Stack NAME is namespaced 'Rag*' so it coexists with the separate project-agent stacks in the
  // SAME shared AWS account (284455008985/eu-west-1) without colliding on the generic 'IngestionStack'
  // name project-agent already owns live. rag-system and project-agent are independent projects that
  // happen to share the account (decision-log D-21). Class name stays IngestionStack (internal).
  return new IngestionStack(app, 'RagIngestionStack', {
    env: { region: 'eu-west-1' },
    terminationProtection: isProd,
    removalPolicy: isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
  });
}
