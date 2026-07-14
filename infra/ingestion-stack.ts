// IngestionStack (ADR-0016/0017): owns the evidence — corpus bucket, GitLab export, exact-lookup
// table, the S3 Vectors Knowledge Base + data source, and (until the Step Functions sync slice
// lands) the export Lambda's own StartIngestionJob trigger. Fresh resources by design (docs/11
// D1): nothing is migrated out of the legacy RagStack, which keeps serving until cutover.
//
// Cross-stack surface (docs/11 Part 1, trimmed per Codex review): knowledgeBaseId, dataSourceId,
// and the exact-lookup table. RetrievalStack must not reach deeper into ingestion internals.
import { App, Stack, RemovalPolicy, Token, type StackProps } from 'aws-cdk-lib';
import { Table, AttributeType, BillingMode } from 'aws-cdk-lib/aws-dynamodb';
import { Bucket, BlockPublicAccess, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { BucketDeployment, Source } from 'aws-cdk-lib/aws-s3-deployment';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { S3VectorsKbConstruct } from './constructs/s3-vectors-kb-construct.js';
import { IngestionConstruct } from './constructs/ingestion-construct.js';
import { ConfluenceIngestionConstruct } from './constructs/confluence-ingestion-construct.js';
import { AttachmentExtractConstruct } from './constructs/attachment-extract-construct.js';
import { CORPUS_PREFIX, INDEXED_PREFIXES, parseCsv } from './config.js';

const SAMPLE_CORPUS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'sample-corpus');

export interface IngestionStackProps extends StackProps {
  // dev default is DESTROY; prod passes RETAIN so the corpus/index survive a stack replacement.
  readonly removalPolicy?: RemovalPolicy;
  readonly allowedProjects?: readonly string[];
  readonly gitlabBaseUrl?: string;
  // Seed sample-corpus/ so a dev KB has content without GitLab. Defaults to true only in dev
  // (DESTROY) with no real projects configured — never auto-seed a prod corpus.
  readonly seedSampleCorpus?: boolean;
}

export class IngestionStack extends Stack {
  readonly knowledgeBaseId: string;
  readonly gitlabDataSourceId: string;
  readonly confluenceDataSourceId: string;
  readonly exactTable: Table;

  constructor(scope: Construct, id: string, props?: IngestionStackProps) {
    super(scope, id, props);
    if (!Token.isUnresolved(this.region) && this.region !== 'eu-west-1') {
      throw new Error(`IngestionStack must deploy to eu-west-1 (invariant #1); got ${this.region}`);
    }
    const removalPolicy = props?.removalPolicy ?? RemovalPolicy.DESTROY;
    const allowedProjects = parseCsv(props?.allowedProjects ?? this.node.tryGetContext('gitlabProjects'));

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

    const kb = new S3VectorsKbConstruct(this, 'S3VectorsKb', {
      knowledgeBaseName: 'rag-s3v-kb',
      corpusBucket,
      inclusionPrefixes: [...INDEXED_PREFIXES],
      removalPolicy,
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

    // GitLab token for ingestion — new secret owned by THIS stack (docs/11 Part 1): populated
    // manually by the owner, manual rotation. The RagStack secret is not shared or migrated.
    const gitlabToken = new Secret(this, 'GitlabToken', {
      description: 'GitLab personal access token (read_repository) for the export Lambda (IngestionStack)',
    });

    // The nightly export. It KEEPS calling StartIngestionJob until the Step Functions sync slice
    // lands (docs/10 hardening item 1) — indexing must always have an owner (Codex sequencing fix).
    new IngestionConstruct(this, 'Ingestion', {
      corpusBucket,
      exactTable: this.exactTable,
      knowledgeBaseId: kb.knowledgeBaseId,
      dataSourceId: this.gitlabDataSourceId,
      gitlabTokenSecret: gitlabToken,
      gitlabBaseUrl: props?.gitlabBaseUrl ?? this.node.tryGetContext('gitlabBaseUrl') ?? 'https://gitlab.com',
      allowedProjects,
      scheduleEnabled: allowedProjects.length > 0,
    });

    // Confluence multimodal capture (ADR-0017): pages → confluence/ (indexed), images/PDFs →
    // confluence-attachments/ (raw, awaiting the BDA text-extraction slice). Closed by default:
    // no spaces configured = schedule OFF and the Lambda refuses at cold start (ADR-0010).
    const allowedSpaces = parseCsv(this.node.tryGetContext('confluenceSpaces'));
    const confluenceSecret = new Secret(this, 'ConfluenceToken', {
      description: 'Confluence Cloud credentials JSON {"email","token"} for the export Lambda (IngestionStack)',
    });
    new ConfluenceIngestionConstruct(this, 'ConfluenceIngestion', {
      corpusBucket,
      knowledgeBaseId: kb.knowledgeBaseId,
      dataSourceId: this.confluenceDataSourceId,
      confluenceSecret,
      confluenceBaseUrl: this.node.tryGetContext('confluenceBaseUrl') ?? 'https://example.atlassian.net',
      allowedSpaces,
      scheduleEnabled: allowedSpaces.length > 0,
    });

    // Image understanding (slice 2c): BDA converts captured attachments into indexed text.
    // Runs after the Confluence export; OFF until a real bdaProfileArn is supplied via context.
    new AttachmentExtractConstruct(this, 'AttachmentExtract', {
      corpusBucket,
      knowledgeBaseId: kb.knowledgeBaseId,
      dataSourceId: this.confluenceDataSourceId,
      bdaProfileArn: this.node.tryGetContext('bdaProfileArn'),
      bdaProjectArn: this.node.tryGetContext('bdaProjectArn'),
    });
  }
}

// Kept separate from buildApp() so tests can build ONLY this stack cheaply.
export function buildIngestionStack(app: App, isProd: boolean): IngestionStack {
  return new IngestionStack(app, 'IngestionStack', {
    env: { region: 'eu-west-1' },
    terminationProtection: isProd,
    removalPolicy: isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
  });
}
