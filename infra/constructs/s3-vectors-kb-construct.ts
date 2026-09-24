// S3VectorsKbConstruct: the ADR-0017 production retrieval index - a classic `VECTOR` Bedrock
// Knowledge Base stored on S3 Vectors, fully native CloudFormation (no custom-resource Lambda,
// unlike ManagedKbConstruct). Design: docs/11_s3_vectors_build_design.md Part 1.
//
// [VERIFY at first dev deploy - docs/11 register items 1/3/7/8]: the live create lifecycle, the
// index parameter set (float32/1024/cosine) against the KB's requirements, the metadata caps
// (TWO caps, different scopes - D-25 as amended 2026-09-24. The RAW S3 Vectors service allows
// 2 KB / 2048 bytes FILTERABLE + 40 KB total + 50 keys per vector, ≤10 non-filterable, and the
// live 2048 B filterable limit below is that one. But a Bedrock Knowledge Base *on* S3 Vectors -
// which is what this construct builds - binds TIGHTER: 1 KB of custom metadata total, filterable
// and non-filterable combined, and 35 keys, with an over-limit sidecar failing the ingestion job.
// BUDGET AGAINST 1 KB / 35. This comment previously called 1 KB/35 "the earlier" figure and
// wrong; that erred toward claiming headroom the architecture does not have), the chunking option set (one-way door: chunking
// cannot change after data-source creation), and the least-privilege s3vectors:* action names -
// the role below is scoped by RESOURCE but uses a service wildcard on actions until the live
// deploy records the exact set. Evidence lands in docs/STEP0_CONSOLE_GATE.md.
import { RemovalPolicy, Stack, Duration } from 'aws-cdk-lib';
import { CfnKnowledgeBase, CfnDataSource } from 'aws-cdk-lib/aws-bedrock';
import { CfnVectorBucket, CfnIndex } from 'aws-cdk-lib/aws-s3vectors';
import { Role, ServicePrincipal, PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { CfnDeliverySource, CfnDeliveryDestination, CfnDelivery, MetricFilter, FilterPattern } from 'aws-cdk-lib/aws-logs';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import type { Construct } from 'constructs';
import { Construct as ConstructBase } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { opsAlarm } from './ops-alarm.js';

// Titan Text Embeddings V2 - doc-confirmed for KB embeddings in eu-west-1 (01_architecture
// Fact-Check Status). 1024 is its default output dimension; float32 is the only S3 Vectors type.
const EMBEDDING_MODEL_ID = 'amazon.titan-embed-text-v2:0';
const EMBEDDING_DIMENSION = 1024;

// Non-filterable metadata keys. LIVE-CORRECTED at the first dev deploy (2026-07-28, [VERIFY]
// resolved): S3 Vectors caps *filterable* metadata at 2048 bytes PER VECTOR, and the Bedrock KB
// itself writes two large free-text keys into every vector's metadata - `AMAZON_BEDROCK_TEXT`
// (the chunk body, ~1.3-3 KB) and `AMAZON_BEDROCK_METADATA` (source attribution, ~0.5 KB). If
// those are left filterable, any chunk whose text pushes the filterable total past 2048 bytes is
// rejected ("Filterable metadata must have at most 2048 bytes") - which failed 8/10 seed docs on
// the first ingestion. They must be declared non-filterable (you never filter on chunk text
// anyway). The sidecar keys (url/title/commit) stay here too for when the sidecar path flows.
// Note: nonFilterableMetadataKeys is fixed at index creation - changing it REPLACES the index
// (docs/11 Part 1; S3 Vectors allows ≤10 non-filterable keys).
const NON_FILTERABLE_METADATA_KEYS = [
  'AMAZON_BEDROCK_TEXT',
  'AMAZON_BEDROCK_METADATA',
  'url',
  'title',
  'commit',
];

export interface S3VectorsKbConstructProps {
  readonly knowledgeBaseName: string;
  readonly corpusBucket: IBucket;
  readonly inclusionPrefixes: readonly string[];
  readonly removalPolicy: RemovalPolicy;
  // Shared ops-alerts topic: when provided, a KB per-document ingestion-FAILURE metric filter raises
  // an alarm here (improvement #1). Optional so the construct stays usable without ops wiring.
  readonly opsTopic?: ITopic;
}

export class S3VectorsKbConstruct extends ConstructBase {
  readonly knowledgeBaseId: string;
  readonly knowledgeBaseArn: string;
  // One data source PER prefix: the classic S3 data source allows AT MOST ONE inclusion prefix
  // ("array with a maximum of one item" - CFN docs; Codex review 019f609c, High #2). Keyed by the
  // prefix so each exporter triggers StartIngestionJob on ITS OWN data source.
  readonly dataSourceIds: Readonly<Record<string, string>>;

  constructor(scope: Construct, id: string, props: S3VectorsKbConstructProps) {
    super(scope, id);
    const stack = Stack.of(this);

    // Vector bucket + index. NOTE: a vector bucket only deletes when EMPTY - dev teardown after a
    // real ingestion needs an empty-first step ([VERIFY] docs/11 register item 1/10).
    const vectorBucket = new CfnVectorBucket(this, 'VectorBucket');
    vectorBucket.applyRemovalPolicy(props.removalPolicy);

    const index = new CfnIndex(this, 'VectorIndex', {
      // ARN, not name: CfnVectorBucket.ref resolves to the ARN, and CfnIndexProps has a separate
      // vectorBucketArn field for exactly this link (Codex review 019f609c, High #1).
      vectorBucketArn: vectorBucket.attrVectorBucketArn,
      dataType: 'float32',
      dimension: EMBEDDING_DIMENSION,
      distanceMetric: 'cosine',
      metadataConfiguration: { nonFilterableMetadataKeys: [...NON_FILTERABLE_METADATA_KEYS] },
    });
    index.applyRemovalPolicy(props.removalPolicy);
    index.addDependency(vectorBucket);

    const embeddingModelArn = stack.formatArn({
      service: 'bedrock',
      account: '', // foundation models are region-scoped, not account-scoped
      resource: 'foundation-model',
      resourceName: EMBEDDING_MODEL_ID,
    });

    // KB service role. Bedrock assumes it to read the corpus, call the embedding model, and
    // read/write the vector index. LEAST-PRIVILEGE tightened from `s3vectors:*` to the explicit
    // CRUD+query set the KB actually uses (ingestion writes, retrieval queries), still scoped to OUR
    // bucket + index resources only. Verified 2026-07-28: ingestion 10/10 + retrieval succeed under
    // this set. If a future KB feature needs another `s3vectors:` action it will AccessDenied - add it.
    const role = new Role(this, 'KbRole', {
      assumedBy: new ServicePrincipal('bedrock.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': stack.account } },
      }),
    });
    role.applyRemovalPolicy(props.removalPolicy); // shares the KB's policy - no orphaned role under RETAIN (old M6 lesson)
    // Read ONLY the indexed prefixes - not manifests (ingestion-state/) or raw attachments
    // (confluence-attachments/), which are outside the KB's evidence surface (Codex Medium #5).
    for (const prefix of props.inclusionPrefixes) {
      props.corpusBucket.grantRead(role, `${prefix}*`);
    }
    role.addToPolicy(
      new PolicyStatement({
        actions: [
          's3vectors:GetVectorBucket',
          's3vectors:GetIndex',
          's3vectors:ListVectors',
          's3vectors:GetVectors',
          's3vectors:PutVectors',
          's3vectors:QueryVectors',
          's3vectors:DeleteVectors',
        ],
        resources: [vectorBucket.attrVectorBucketArn, index.attrIndexArn],
      }),
    );
    role.addToPolicy(
      new PolicyStatement({
        actions: ['bedrock:InvokeModel'],
        resources: [embeddingModelArn],
      }),
    );

    const kb = new CfnKnowledgeBase(this, 'KnowledgeBase', {
      name: props.knowledgeBaseName,
      roleArn: role.roleArn,
      knowledgeBaseConfiguration: {
        type: 'VECTOR',
        vectorKnowledgeBaseConfiguration: { embeddingModelArn },
      },
      storageConfiguration: {
        type: 'S3_VECTORS',
        s3VectorsConfiguration: {
          vectorBucketArn: vectorBucket.attrVectorBucketArn,
          indexArn: index.attrIndexArn,
        },
      },
    });
    kb.applyRemovalPolicy(props.removalPolicy);
    kb.node.addDependency(role);

    // Chunking is a ONE-WAY DOOR (docs/11 D2): changing it means recreating the data source and
    // re-ingesting. Fixed 512 tokens / 20% overlap - confirm the live option set before the first
    // deploy ([VERIFY] register item 7). One data source per prefix (max-one-inclusion-prefix
    // CFN constraint - Codex High #2).
    const dataSourceIds: Record<string, string> = {};
    for (const prefix of props.inclusionPrefixes) {
      const suffix = prefix.replace(/\W+/g, '') || 'root';
      const dataSource = new CfnDataSource(this, `CorpusDataSource-${suffix}`, {
        name: `${props.knowledgeBaseName}-s3-${suffix}`,
        knowledgeBaseId: kb.attrKnowledgeBaseId,
        // DELETE keeps the index in lockstep with the corpus bucket: tombstoned docs vanish from
        // the index on the next sync (invariant #10 - never cite a tombstoned doc).
        dataDeletionPolicy: 'DELETE',
        dataSourceConfiguration: {
          type: 'S3',
          s3Configuration: {
            bucketArn: props.corpusBucket.bucketArn,
            inclusionPrefixes: [prefix],
          },
        },
        vectorIngestionConfiguration: {
          chunkingConfiguration: {
            chunkingStrategy: 'FIXED_SIZE',
            fixedSizeChunkingConfiguration: { maxTokens: 512, overlapPercentage: 20 },
          },
        },
      });
      dataSource.applyRemovalPolicy(props.removalPolicy);
      dataSourceIds[prefix] = dataSource.attrDataSourceId;
    }

    // KB ingestion observability (GitHub-research improvement #1): native CloudWatch Logs vended
    // delivery from the KB emits PER-DOCUMENT ingestion outcomes. Without this a sync job can report
    // COMPLETE while individual documents silently fail to embed (invisible until missing citations
    // are noticed - exactly the 8/10 class of failure we hit live). Source (KB) -> Destination (log
    // group) -> Delivery. A metric filter on FAILED events raises an OpsAlerts alarm so a partial
    // failure is caught, not discovered later.
    const kbLogGroup = opsLogGroup(this, 'KbLogs');
    const deliverySource = new CfnDeliverySource(this, 'KbLogSource', {
      name: `${stack.stackName}-kb-logs`,
      resourceArn: kb.attrKnowledgeBaseArn,
      logType: 'APPLICATION_LOGS',
    });
    const deliveryDestination = new CfnDeliveryDestination(this, 'KbLogDest', {
      name: `${stack.stackName}-kb-logs`,
      destinationResourceArn: kbLogGroup.logGroupArn,
    });
    const delivery = new CfnDelivery(this, 'KbLogDelivery', {
      deliverySourceName: deliverySource.name,
      deliveryDestinationArn: deliveryDestination.attrArn,
    });
    delivery.addDependency(deliverySource);
    delivery.addDependency(deliveryDestination);

    if (props.opsTopic) {
      const failures = new MetricFilter(this, 'KbIngestionFailures', {
        logGroup: kbLogGroup,
        // LIVE-VERIFIED log shape (2026-07-29): the KB emits StartIngestionJob.StatusChanged events
        // carrying `event.resource_statistics.number_of_resources_failed`. Alarm when it's > 0 - this
        // catches the "job COMPLETE but N docs silently failed to embed" class (e.g. the live 8/10
        // metadata-cap failure) that job-level status alone hides.
        filterPattern: FilterPattern.numberValue('$.event.resource_statistics.number_of_resources_failed', '>', 0),
        metricNamespace: 'RagIngestion',
        metricName: 'KbDocumentIngestionFailures',
        metricValue: '$.event.resource_statistics.number_of_resources_failed',
      });
      opsAlarm(this, 'KbIngestionFailureAlarm', {
        topic: props.opsTopic,
        metric: failures.metric({ statistic: 'Sum', period: Duration.minutes(5) }),
        threshold: 1,
        alarmDescription: 'Bedrock KB reported one or more per-document ingestion FAILURES',
      });
    }

    this.knowledgeBaseId = kb.attrKnowledgeBaseId;
    this.knowledgeBaseArn = kb.attrKnowledgeBaseArn;
    this.dataSourceIds = dataSourceIds;
  }
}
