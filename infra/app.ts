// CDK app entry point. Synthesizes the 2 ADR-0016/0017 target stacks by default,
// RagIngestionStack and RagRetrievalStack (D-105). Optional stacks sit behind context flags:
// buildApp() appends RagDocsStack only when `--context docsStack=true` is set (D-51), and the
// legacy RagStack only when `--context legacyStack=true` is set.
// The `Rag*` prefix is load-bearing, not cosmetic: account 284455008985 is shared with
// project-agent, which runs a live `IngestionStack` (D-21, guarded by tests/stack-namespace.test.ts).
// Every stack is pinned to eu-west-1 (AGENTS.md rule 1); the region fitness test asserts it.
// Synth must not call AWS; deploy-time checks live in scripts/ (D-56).
import { App, Stack, RemovalPolicy, Tags, type StackProps } from 'aws-cdk-lib';
import { Table, AttributeType, BillingMode } from 'aws-cdk-lib/aws-dynamodb';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { Bucket, BlockPublicAccess, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { BucketDeployment, Source } from 'aws-cdk-lib/aws-s3-deployment';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';
import { SOURCE_LEASE_SECONDS } from './constructs/sync-workflow-construct.js';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ManagedKbConstruct } from './constructs/managed-kb-construct.js';
import { QueryApiConstruct } from './constructs/query-api-construct.js';
import { IngestionConstruct } from './constructs/ingestion-construct.js';
import { ConfluenceIngestionConstruct } from './constructs/confluence-ingestion-construct.js';
import { CostControlConstruct } from './constructs/cost-control-construct.js';
import { buildIngestionStack } from './ingestion-stack.js';
import { buildRetrievalStack } from './retrieval-stack.js';
import { productionContextIsAllowed } from './production-deploy-guard.js';
import { buildDocsStack, DOCS_SITE_PATH } from './web-stack.js';
import { existsSync } from 'node:fs';
import { assertEuWest1 } from './region.js';
import {
  ENV,
  DEFAULT_DAILY_CAP,
  COST_TAG_KEY,
  COST_TAG_VALUE,
  CORPUS_PREFIX,
  INDEXED_PREFIXES,
  parseCsv,
  parseBoolean,
  parseOrigins,
  parsePositiveInteger,
  parseOptionalUnitInterval,
} from './config.js';

const SAMPLE_CORPUS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'sample-corpus');

export interface RagStackProps extends StackProps {
  // dev default is DESTROY; prod passes RETAIN so data/KB survive a stack replacement.
  readonly removalPolicy?: RemovalPolicy;
  readonly dailyCap?: number;
  readonly allowedOrigins?: readonly string[];
  // GitLab ingestion scope (ADR-0010). Empty = ingestion deploys but does nothing until configured.
  readonly allowedProjects?: readonly string[];
  readonly gitlabBaseUrl?: string;
  // Seed sample-corpus/ into the bucket so a dev KB has content without GitLab. Defaults to true
  // only when removalPolicy is DESTROY (i.e. dev) - never auto-seed a prod corpus.
  readonly seedSampleCorpus?: boolean;
  // GET / query console (ticket 20, D-51). Default true (dev); buildApp passes false in prod.
  readonly queryConsole?: boolean;
}

export class RagStack extends Stack {
  constructor(scope: Construct, id: string, props?: RagStackProps) {
    super(scope, id, props);
    assertEuWest1(this);
    const removalPolicy = props?.removalPolicy ?? RemovalPolicy.DESTROY;
    const dailyCap = parsePositiveInteger(props?.dailyCap ?? this.node.tryGetContext('dailyCap'), DEFAULT_DAILY_CAP, 'dailyCap');
    const allowedOrigins = parseOrigins(props?.allowedOrigins ?? this.node.tryGetContext('allowedOrigins'));
    const allowedProjects = parseCsv(props?.allowedProjects ?? this.node.tryGetContext('gitlabProjects'));

    // Org-wide cost counter + kill-switch (DynamoCostGuard). Single 'pk' string key; TTL on
    // 'ttl' expires daily-counter items after two days.
    const costTable = new Table(this, 'CostTable', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      removalPolicy,
    });

    // Exact-lookup index (DynamoExactLookup). Composite key value `kind#value` stored under 'pk'.
    const exactTable = new Table(this, 'ExactIndexTable', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      removalPolicy,
    });

    // Immutable audit sink for /query (CloudWatchAuditLog, ADR-0009 no-SSO MVP substitute).
    const auditLogGroup = new LogGroup(this, 'AuditLogGroup', {
      logGroupName: '/rag/audit',
      retention: RetentionDays.ONE_MONTH,
      removalPolicy,
    });

    // The S3 corpus spine: ingestion writes here, the managed KB connector reads here.
    const corpusBucket = new Bucket(this, 'CorpusBucket', {
      encryption: BucketEncryption.S3_MANAGED,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy,
      autoDeleteObjects: removalPolicy === RemovalPolicy.DESTROY, // dev only; never empties a RETAIN bucket
    });

    // The Managed KB + its S3 data source (Lambda-backed custom resources - AGENTS.md rule 12). The KB
    // connector reads `corpusBucket` under the gitlab/ prefix.
    const managedKb = new ManagedKbConstruct(this, 'ManagedKb', {
      knowledgeBaseName: 'rag-managed-kb',
      corpusBucket,
      // Both engines index the same prefixes (gitlab/ + confluence/) so the ADR-0017 side-by-side
      // test compares identical corpora. [VERIFY at next deploy]: the MANAGED connector's
      // filterConfiguration.inclusionPrefixes is an array (live-confirmed with ONE item); the
      // classic S3 data source caps it at one item per data source - if the managed connector
      // rejects two, split into one managed data source per prefix like the S3 Vectors engine.
      inclusionPrefixes: [...INDEXED_PREFIXES],
      removalPolicy,
    });

    // Dev convenience: seed the fake sample corpus so a dev KB has content without a live GitLab.
    // Lands under gitlab/ so the data source indexes it. Default ON only in dev (DESTROY) AND when
    // NO real GitLab projects are configured - so once real ingestion is wired the
    // seed stops, avoiding any collision with real gitlab/<repo>/ output.
    if (props?.seedSampleCorpus ?? (removalPolicy === RemovalPolicy.DESTROY && allowedProjects.length === 0)) {
      new BucketDeployment(this, 'SeedCorpus', {
        sources: [Source.asset(SAMPLE_CORPUS_DIR)],
        destinationBucket: corpusBucket,
        destinationKeyPrefix: `${CORPUS_PREFIX}meridian/handbook`,
        prune: false, // never delete OTHER objects (e.g. real ingestion output) on a seed deploy
        // retainOnDelete:false so when this seed is removed (i.e. gitlabProjects gets configured and
        // the construct is no longer created), its sample objects are CLEANED UP instead of
        // lingering in the crawled gitlab/ prefix and polluting retrieval.
        retainOnDelete: false,
      });
    }

    new QueryApiConstruct(this, 'QueryApi', {
      backend: 'managed-kb',
      knowledgeBaseId: managedKb.knowledgeBaseId,
      costTable,
      freshnessTable: costTable, // legacy: pause item only, no source watermarks
      exactTable,
      auditLogGroup,
      dailyCap,
      allowedOrigins,
      groundingThreshold: parseOptionalUnitInterval(this.node.tryGetContext('groundingThreshold')),
      guardrailTier: this.node.tryGetContext('guardrailTier'), // ticket 15, D-99
      queryConsole: props?.queryConsole ?? true,
    });

    // GitLab token for ingestion (placeholder secret; [VERIFY] populate the real PAT before deploy).
    const gitlabToken = new Secret(this, 'GitlabToken', {
      description: 'GitLab personal access token (read_api) for the export Lambda',
    });

    new IngestionConstruct(this, 'Ingestion', {
      corpusBucket,
      exactTable,
      knowledgeBaseId: managedKb.knowledgeBaseId,
      dataSourceId: managedKb.dataSourceId,
      gitlabTokenSecret: gitlabToken,
      gitlabBaseUrl: props?.gitlabBaseUrl ?? this.node.tryGetContext('gitlabBaseUrl') ?? 'https://gitlab.com',
      allowedProjects,
      // Only run the scheduled export once real GitLab projects are configured (a bare dev deploy uses
      // the seeded sample corpus instead, so the schedule stays off and the DLQ stays empty).
      scheduleEnabled: allowedProjects.length > 0,
      leaseSeconds: SOURCE_LEASE_SECONDS, // one derivation, never a second 4-hour literal
    });

    // Confluence page text is the only Confluence scope (attachments were deleted, D-71).
    const allowedSpaces = parseCsv(this.node.tryGetContext('confluenceSpaces'));
    const confluenceSecret = new Secret(this, 'ConfluenceToken', {
      description: 'Confluence Cloud credentials JSON {"email","token"} for the export Lambda (RagStack)',
    });
    new ConfluenceIngestionConstruct(this, 'ConfluenceIngestion', {
      corpusBucket,
      knowledgeBaseId: managedKb.knowledgeBaseId,
      dataSourceId: managedKb.dataSourceId,
      confluenceSecret,
      confluenceBaseUrl: this.node.tryGetContext('confluenceBaseUrl') ?? 'https://example.atlassian.net',
      allowedSpaces,
      scheduleEnabled: allowedSpaces.length > 0,
      leaseSeconds: SOURCE_LEASE_SECONDS, // one derivation, never a second 4-hour literal
    });

    // Money backstop: daily Budgets alarm → circuit-breaker → flips the kill-switch item (ADR-0007).
    new CostControlConstruct(this, 'CostControl', { costTable });
  }
}

function requireBuild(flag: string, path: string, how: string): void {
  if (!existsSync(path)) throw new Error(`--context ${flag}=true needs the built assets at ${path} (run ${how} first)`);
}

// Exported so the region fitness test can build the app without synthesising.
// `context` lets tests pass the flags that `cdk --context` would.
export function buildApp(context?: Record<string, unknown>): App {
  const app = new App({ context });
  // `--context env=prod` switches on production safety: RETAIN data/KB on stack replacement and
  // CloudFormation termination protection (so an accidental destroy can't wipe the corpus/KB).
  // Dev (default) stays DESTROY + auto-clean for cheap teardown.
  const isProd = productionContextIsAllowed(app.node.tryGetContext('env'));
  // Stamp every resource in every stack with the cost-allocation tag. This is what makes the daily
  // Budget in CostControlConstruct measure THIS project only - project-agent shares the account
  // (D-21), and an unfiltered budget would let its spend trip our kill-switch.
  Tags.of(app).add(COST_TAG_KEY, COST_TAG_VALUE);
  // Legacy engine (ADR-0017): keeps serving until the cutover soak completes, then is deleted.
  // Opt-in by `--context legacyStack=true` (review M6, D-105): its controls are weaker, so a plain
  // `cdk synth` or `--all` never builds it.
  if (parseBoolean(app.node.tryGetContext('legacyStack'), false)) {
    new RagStack(app, 'RagStack', {
      env: ENV,
      terminationProtection: isProd,
      removalPolicy: isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      queryConsole: !isProd,
    });
  }
  // Target engine (ADR-0016/0017): IngestionStack owns the evidence; RetrievalStack owns /query.
  const ingestion = buildIngestionStack(app, isProd);
  buildRetrievalStack(app, ingestion, isProd);

  // The published-docs stack is OPT-IN by an explicit context flag (D-51), never by the presence of a
  // build folder, so `cdk synth` is identical with or without `site/`. Build the site, then pass the
  // flag: `cdk deploy RagDocsStack --context docsStack=true`. There is no chat-app stack (ticket 20).
  if (parseBoolean(app.node.tryGetContext('docsStack'), false)) {
    requireBuild('docsStack', DOCS_SITE_PATH, 'mkdocs build');
    buildDocsStack(app, isProd);
  }
  return app;
}

// CDK entry point (cdk.json -> `pnpm exec tsx infra/app.ts`). Constructing the app is enough; the CDK
// CLI auto-synthesises on exit.
buildApp();
