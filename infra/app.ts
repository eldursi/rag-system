// CDK app entry point. Defines the RAG data/KB stack (ticket #5/#6). Region is pinned to
// eu-west-1 (invariant #1); the region fitness test asserts it on every stack.
//
// GATE NOTE (ADR-0011/0013): these resources are built ahead of the bake-off gate on explicit user
// instruction, against fact-checked shapes. Nothing here is DEPLOYED until the gate is green —
// `cdk synth` is the checkpoint.
import { App, Stack, RemovalPolicy, Token, type StackProps } from 'aws-cdk-lib';
import { Table, AttributeType, BillingMode } from 'aws-cdk-lib/aws-dynamodb';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { Bucket, BlockPublicAccess, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { BucketDeployment, Source } from 'aws-cdk-lib/aws-s3-deployment';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ManagedKbConstruct } from './constructs/managed-kb-construct.js';
import { QueryApiConstruct } from './constructs/query-api-construct.js';
import { IngestionConstruct } from './constructs/ingestion-construct.js';
import { CostControlConstruct } from './constructs/cost-control-construct.js';

const ENV = { region: 'eu-west-1' } as const; // invariant #1: eu-west-1 only
const DEFAULT_DAILY_CAP = 2000;
// RFC 5737 TEST-NET range: closed-by-default placeholder until real office/VPN CIDRs are supplied.
const DEFAULT_ALLOWED_CIDRS = ['203.0.113.0/24'];
const SAMPLE_CORPUS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'sample-corpus');
const CORPUS_PREFIX = 'gitlab/'; // the KB data source crawls this; ingestion-state/ stays outside it

export interface RagStackProps extends StackProps {
  // dev default is DESTROY; prod passes RETAIN so data/KB survive a stack replacement.
  readonly removalPolicy?: RemovalPolicy;
  readonly dailyCap?: number;
  readonly allowedCidrs?: readonly string[];
  // GitLab ingestion scope (ADR-0010). Empty = ingestion deploys but does nothing until configured.
  readonly allowedProjects?: readonly string[];
  readonly gitlabBaseUrl?: string;
  // Seed sample-corpus/ into the bucket so a dev KB has content without GitLab. Defaults to true
  // only when removalPolicy is DESTROY (i.e. dev) — never auto-seed a prod corpus.
  readonly seedSampleCorpus?: boolean;
}

export class RagStack extends Stack {
  constructor(scope: Construct, id: string, props?: RagStackProps) {
    super(scope, id, props);
    // Invariant #1 enforced on the STACK itself, not just buildApp(): the exported RagStack can be
    // instantiated elsewhere, so fail fast if it's ever pinned to another region (Codex full-review
    // L10). Only assert when the region is concrete (a token means env-agnostic synth — skip).
    if (!Token.isUnresolved(this.region) && this.region !== 'eu-west-1') {
      throw new Error(`RagStack must deploy to eu-west-1 (invariant #1); got ${this.region}`);
    }
    const removalPolicy = props?.removalPolicy ?? RemovalPolicy.DESTROY;
    const dailyCap = parsePositiveInteger(props?.dailyCap ?? this.node.tryGetContext('dailyCap'), DEFAULT_DAILY_CAP);
    const allowedCidrs = parseCidrs(props?.allowedCidrs ?? this.node.tryGetContext('allowedCidrs'), DEFAULT_ALLOWED_CIDRS);
    const allowedProjects = parseCsv(props?.allowedProjects ?? this.node.tryGetContext('gitlabProjects'));

    // Org-wide cost counter + idempotency + kill-switch (DynamoCostGuard). Single 'pk' string key;
    // TTL on 'ttl' auto-expires idem (15 min) and daily-counter (2 day) items.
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
      retention: RetentionDays.ONE_YEAR,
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

    // The Managed KB + its S3 data source (Lambda-backed custom resources — invariant #9). The KB
    // connector reads `corpusBucket` under the gitlab/ prefix.
    const managedKb = new ManagedKbConstruct(this, 'ManagedKb', {
      knowledgeBaseName: 'rag-managed-kb',
      corpusBucket,
      inclusionPrefixes: [CORPUS_PREFIX],
      removalPolicy,
    });

    // Dev convenience: seed the fake sample corpus so a dev KB has content without a live GitLab.
    // Lands under gitlab/ so the data source indexes it. Default ON only in dev (DESTROY) AND when
    // NO real GitLab projects are configured (Codex Medium) — so once real ingestion is wired the
    // seed stops, avoiding any collision with real gitlab/<repo>/ output.
    if (props?.seedSampleCorpus ?? (removalPolicy === RemovalPolicy.DESTROY && allowedProjects.length === 0)) {
      new BucketDeployment(this, 'SeedCorpus', {
        sources: [Source.asset(SAMPLE_CORPUS_DIR)],
        destinationBucket: corpusBucket,
        destinationKeyPrefix: `${CORPUS_PREFIX}meridian/handbook`,
        prune: false, // never delete OTHER objects (e.g. real ingestion output) on a seed deploy
        // retainOnDelete:false so when this seed is removed (i.e. gitlabProjects gets configured and
        // the construct is no longer created), its sample objects are CLEANED UP instead of
        // lingering in the crawled gitlab/ prefix and polluting retrieval (Codex Medium).
        retainOnDelete: false,
      });
    }

    new QueryApiConstruct(this, 'QueryApi', {
      knowledgeBaseId: managedKb.knowledgeBaseId,
      costTable,
      exactTable,
      auditLogGroup,
      dailyCap,
      allowedCidrs: [...allowedCidrs],
      groundingThreshold: parseOptionalUnitInterval(this.node.tryGetContext('groundingThreshold')),
    });

    // GitLab token for ingestion (placeholder secret; [VERIFY] populate the real PAT before deploy).
    const gitlabToken = new Secret(this, 'GitlabToken', {
      description: 'GitLab personal access token (read_repository) for the export Lambda',
    });

    new IngestionConstruct(this, 'Ingestion', {
      corpusBucket,
      exactTable,
      knowledgeBaseId: managedKb.knowledgeBaseId,
      dataSourceId: managedKb.dataSourceId,
      gitlabTokenSecret: gitlabToken,
      gitlabBaseUrl: props?.gitlabBaseUrl ?? this.node.tryGetContext('gitlabBaseUrl') ?? 'https://gitlab.com',
      allowedProjects,
      // Only run the nightly export once real GitLab projects are configured (a bare dev deploy uses
      // the seeded sample corpus instead, so the schedule stays off and the DLQ stays empty).
      scheduleEnabled: allowedProjects.length > 0,
    });

    // Money backstop: daily Budgets alarm → circuit-breaker → flips the kill-switch item (#14).
    new CostControlConstruct(this, 'CostControl', { costTable });
  }
}

function parseOptionalUnitInterval(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(n) || n < 0 || n > 1) {
    throw new Error(`groundingThreshold must be a number in [0, 1] (got ${JSON.stringify(value)})`);
  }
  return n;
}

function parseCsv(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const parts = Array.isArray(value) ? value : String(value).split(',');
  return parts.map((v) => String(v).trim()).filter((v) => v.length > 0);
}

function parsePositiveInteger(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`dailyCap config must be a positive integer (got ${JSON.stringify(value)})`);
  }
  return n;
}

function parseCidrs(value: unknown, fallback: readonly string[]): string[] {
  if (value === undefined) return [...fallback];
  const cidrs = Array.isArray(value) ? value : String(value).split(',');
  const cleaned = cidrs.map((v) => String(v).trim()).filter((v) => v.length > 0);
  if (cleaned.length === 0) {
    throw new Error('allowedCidrs config must contain at least one CIDR');
  }
  for (const cidr of cleaned) {
    assertValidCidr(cidr);
  }
  return cleaned;
}

function assertValidCidr(cidr: string): void {
  const [address, prefix, extra] = cidr.split('/');
  if (!address || prefix === undefined || extra !== undefined) {
    throw new Error(`allowedCidrs entries must be CIDR ranges (got ${JSON.stringify(cidr)})`);
  }
  const version = isIP(address);
  if (version === 0 || !/^\d+$/.test(prefix)) {
    throw new Error(`allowedCidrs entries must be valid CIDR ranges (got ${JSON.stringify(cidr)})`);
  }
  const prefixLength = Number(prefix);
  const maxPrefix = version === 4 ? 32 : 128;
  if (prefixLength < 0 || prefixLength > maxPrefix) {
    throw new Error(`allowedCidrs prefix is out of range (got ${JSON.stringify(cidr)})`);
  }
  if (prefixLength === 0) {
    throw new Error(`allowedCidrs must not include a global /0 range (got ${JSON.stringify(cidr)})`);
  }
}

// Exported so the region fitness test can build the app without synthesising.
export function buildApp(): App {
  const app = new App();
  // `--context env=prod` switches on production safety: RETAIN data/KB on stack replacement and
  // CloudFormation termination protection (so an accidental destroy can't wipe the corpus/KB).
  // Dev (default) stays DESTROY + auto-clean for cheap teardown.
  const isProd = app.node.tryGetContext('env') === 'prod';
  new RagStack(app, 'RagStack', {
    env: ENV,
    terminationProtection: isProd,
    removalPolicy: isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
  });
  return app;
}

// CDK entry point (cdk.json -> `npx tsx infra/app.ts`). Constructing the app is enough; the CDK
// CLI auto-synthesises on exit.
buildApp();
