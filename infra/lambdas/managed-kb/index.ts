// Custom-resource handler for ManagedKbConstruct (invariant #9, ADR/01 §3). CloudFormation has no
// native managed-vector-store KB type (fact-checked 2026-06-22: AWS::Bedrock::KnowledgeBase still
// only supports OpenSearch/Aurora/S3Vectors/Pinecone/Neptune/RDS), so we provision the Managed KB
// via the SDK behind a CDK custom-resource Provider.
//
// TypeScript, esbuild-bundled by NodejsFunction with the pinned @aws-sdk/client-bedrock-agent
// (the brand-new MANAGED API won't be in the Lambda runtime's bundled SDK at deploy time - Codex
// full-review M7). Shapes verified against @aws-sdk/client-bedrock-agent 3.1073.0.
//
// The lifecycle logic is split into pure, client-INJECTED core functions (`handleEvent`,
// `checkComplete`) so it is unit-testable with a fake client and ZERO live AWS calls (ADR-0013);
// the Lambda exports (`onEvent`/`isComplete`) are thin wrappers binding the real region-pinned client.
import {
  BedrockAgentClient,
  CreateKnowledgeBaseCommand,
  GetKnowledgeBaseCommand,
  DeleteKnowledgeBaseCommand,
  UpdateKnowledgeBaseCommand,
  CreateDataSourceCommand,
  GetDataSourceCommand,
  DeleteDataSourceCommand,
  UpdateDataSourceCommand,
} from '@aws-sdk/client-bedrock-agent';

// Minimal shapes of the CloudFormation custom-resource event + the SDK surface we use, so the core
// functions are typed without pulling the full CFN types (these handlers read only a few fields).
export interface CustomResourceEvent {
  readonly RequestType: string; // 'Create' | 'Update' | 'Delete'
  readonly RequestId: string;
  readonly PhysicalResourceId?: string;
  readonly ResourceProperties?: { readonly name?: string; readonly roleArn?: string };
}
export interface KbClient {
  send(command: unknown): Promise<unknown>;
}
interface KnowledgeBaseResponse {
  knowledgeBase?: { knowledgeBaseId?: string; status?: string; failureReasons?: string[] };
}

// type=MANAGED + embeddingModelType=MANAGED → no storageConfiguration required. One definition
// reused by Create and Update so they cannot drift.
const MANAGED_KB_CONFIG = {
  type: 'MANAGED' as const,
  managedKnowledgeBaseConfiguration: { embeddingModelType: 'MANAGED' as const },
};

const REGION = process.env.AWS_REGION ?? 'eu-west-1'; // invariant #1

function errorName(e: unknown): string | undefined {
  return (e as { name?: string } | null)?.name;
}

// Core onEvent logic (client injected). Starts the lifecycle operation; isComplete does the waiting.
export async function handleEvent(
  event: CustomResourceEvent,
  client: KbClient,
): Promise<{ PhysicalResourceId: string; Data?: { KnowledgeBaseId: string } }> {
  const props = event.ResourceProperties ?? {};
  if (event.RequestType === 'Create') {
    const resp = (await client.send(
      new CreateKnowledgeBaseCommand({
        // clientToken makes create idempotent: a Lambda/Provider retry after a service-side create
        // but before we return won't duplicate/orphan a KB. RequestId is stable across retries of
        // this CFN request (Codex infra review, High).
        clientToken: event.RequestId,
        name: props.name,
        roleArn: props.roleArn,
        knowledgeBaseConfiguration: MANAGED_KB_CONFIG,
      }),
    )) as KnowledgeBaseResponse;
    const id = resp.knowledgeBase?.knowledgeBaseId;
    if (!id) throw new Error('CreateKnowledgeBase returned no knowledgeBaseId');
    return { PhysicalResourceId: id, Data: { KnowledgeBaseId: id } };
  }
  if (event.RequestType === 'Update') {
    // Apply name/role changes rather than silently no-op'ing (Codex infra review). If the API
    // rejects an unsupported change it throws → the CFN update fails visibly instead of lying.
    const id = event.PhysicalResourceId;
    if (!id) throw new Error('Update event missing PhysicalResourceId');
    await client.send(
      new UpdateKnowledgeBaseCommand({
        knowledgeBaseId: id,
        name: props.name,
        roleArn: props.roleArn,
        knowledgeBaseConfiguration: MANAGED_KB_CONFIG,
      }),
    );
    return { PhysicalResourceId: id, Data: { KnowledgeBaseId: id } };
  }
  if (event.RequestType === 'Delete') {
    const id = event.PhysicalResourceId;
    if (!id) throw new Error('Delete event missing PhysicalResourceId');
    try {
      await client.send(new DeleteKnowledgeBaseCommand({ knowledgeBaseId: id }));
    } catch (e) {
      // Already gone / never created → treat delete as done (idempotent).
      if (errorName(e) !== 'ResourceNotFoundException') throw e;
    }
    return { PhysicalResourceId: id };
  }
  throw new Error(`unsupported RequestType: ${event.RequestType}`);
}

// Core isComplete logic (client injected). Polls until the KB reaches a terminal state; the
// Provider re-invokes on an interval until IsComplete=true (or its total timeout elapses).
export async function checkComplete(
  event: CustomResourceEvent,
  client: KbClient,
): Promise<{ IsComplete: boolean; Data?: { KnowledgeBaseId: string } }> {
  const id = event.PhysicalResourceId;
  if (!id) throw new Error('isComplete event missing PhysicalResourceId');
  if (event.RequestType === 'Delete') {
    try {
      const resp = (await client.send(new GetKnowledgeBaseCommand({ knowledgeBaseId: id }))) as KnowledgeBaseResponse;
      // Fail fast on a terminal delete failure instead of polling to the Provider timeout (Codex infra review).
      if (resp.knowledgeBase?.status === 'DELETE_UNSUCCESSFUL') {
        throw new Error(`knowledge base ${id} delete failed: ${(resp.knowledgeBase?.failureReasons ?? []).join('; ')}`);
      }
      return { IsComplete: false }; // still deleting
    } catch (e) {
      if (errorName(e) === 'ResourceNotFoundException') return { IsComplete: true };
      throw e;
    }
  }
  // Create / Update: wait for ACTIVE; fail loudly on a terminal failure.
  const resp = (await client.send(new GetKnowledgeBaseCommand({ knowledgeBaseId: id }))) as KnowledgeBaseResponse;
  const status = resp.knowledgeBase?.status;
  if (status === 'ACTIVE') return { IsComplete: true, Data: { KnowledgeBaseId: id } };
  if (status === 'FAILED' || status === 'DELETE_UNSUCCESSFUL' || status === 'UPDATE_UNSUCCESSFUL') {
    throw new Error(`knowledge base ${id} entered ${status}: ${(resp.knowledgeBase?.failureReasons ?? []).join('; ')}`);
  }
  return { IsComplete: false }; // CREATING → keep polling
}

// ---------------------------------------------------------------------------
// S3 data-source lifecycle (a SECOND custom resource, depends on the KB). The managed KB needs a
// data source or retrieval has nothing to read; for a MANAGED KB the data source is a
// MANAGED_KNOWLEDGE_BASE_CONNECTOR, not a self-managed s3Configuration.
// ---------------------------------------------------------------------------
export interface DataSourceEvent {
  readonly RequestType: string;
  readonly RequestId: string;
  readonly PhysicalResourceId?: string; // = dataSourceId after create
  readonly ResourceProperties?: {
    readonly knowledgeBaseId?: string;
    readonly name?: string;
    readonly bucketName?: string;
    readonly bucketOwnerAccountId?: string;
    readonly inclusionPrefixes?: string[];
  };
}
interface DataSourceResponse {
  dataSource?: { dataSourceId?: string; status?: string; failureReasons?: string[] };
}

// Build the MANAGED S3 connector config. Shape CONFIRMED against the live eu-west-1 API + AWS docs
// (kb-managed-ds-s3): connectorParameters needs `type: 'S3'` + `version: '1'`, the bucket via
// `connectionConfiguration.bucketName` (NOT a bucket ARN), and S3 key prefixes under
// `filterConfiguration.inclusionPrefixes`. (The first deploy failed with "Connector type is
// required in connector parameters" - this is the corrected shape.)
function dataSourceConfiguration(bucketName: string, bucketOwnerAccountId?: string, inclusionPrefixes?: string[]) {
  return {
    type: 'MANAGED_KNOWLEDGE_BASE_CONNECTOR' as const,
    managedKnowledgeBaseConnectorConfiguration: {
      connectorParameters: {
        type: 'S3',
        version: '1',
        connectionConfiguration: {
          bucketName,
          ...(bucketOwnerAccountId ? { bucketOwnerAccountId } : {}),
        },
        ...(inclusionPrefixes && inclusionPrefixes.length ? { filterConfiguration: { inclusionPrefixes } } : {}),
      },
    },
  };
}

export async function handleDataSourceEvent(
  event: DataSourceEvent,
  client: KbClient,
): Promise<{ PhysicalResourceId: string; Data?: { DataSourceId: string } }> {
  const props = event.ResourceProperties ?? {};
  const kbId = props.knowledgeBaseId;
  if (!kbId) throw new Error('data source event missing knowledgeBaseId');

  if (event.RequestType === 'Create') {
    if (!props.bucketName) throw new Error('data source Create missing bucketName');
    const resp = (await client.send(
      new CreateDataSourceCommand({
        clientToken: event.RequestId, // idempotent create across CFN retries
        knowledgeBaseId: kbId,
        name: props.name,
        dataSourceConfiguration: dataSourceConfiguration(props.bucketName, props.bucketOwnerAccountId, props.inclusionPrefixes),
      }),
    )) as DataSourceResponse;
    const id = resp.dataSource?.dataSourceId;
    if (!id) throw new Error('CreateDataSource returned no dataSourceId');
    return { PhysicalResourceId: id, Data: { DataSourceId: id } };
  }
  if (event.RequestType === 'Update') {
    const id = event.PhysicalResourceId;
    if (!id) throw new Error('data source Update missing PhysicalResourceId');
    if (!props.bucketName) throw new Error('data source Update missing bucketName');
    await client.send(
      new UpdateDataSourceCommand({
        knowledgeBaseId: kbId,
        dataSourceId: id,
        name: props.name,
        dataSourceConfiguration: dataSourceConfiguration(props.bucketName, props.bucketOwnerAccountId, props.inclusionPrefixes),
      }),
    );
    return { PhysicalResourceId: id, Data: { DataSourceId: id } };
  }
  if (event.RequestType === 'Delete') {
    const id = event.PhysicalResourceId;
    if (!id) throw new Error('data source Delete missing PhysicalResourceId');
    try {
      await client.send(new DeleteDataSourceCommand({ knowledgeBaseId: kbId, dataSourceId: id }));
    } catch (e) {
      if (errorName(e) !== 'ResourceNotFoundException') throw e; // already gone → idempotent
    }
    return { PhysicalResourceId: id };
  }
  throw new Error(`unsupported RequestType: ${event.RequestType}`);
}

export async function checkDataSourceComplete(
  event: DataSourceEvent,
  client: KbClient,
): Promise<{ IsComplete: boolean; Data?: { DataSourceId: string } }> {
  const kbId = event.ResourceProperties?.knowledgeBaseId;
  const id = event.PhysicalResourceId;
  if (!kbId || !id) throw new Error('data source isComplete missing knowledgeBaseId/PhysicalResourceId');
  if (event.RequestType === 'Delete') {
    try {
      const resp = (await client.send(new GetDataSourceCommand({ knowledgeBaseId: kbId, dataSourceId: id }))) as DataSourceResponse;
      if (resp.dataSource?.status === 'DELETE_UNSUCCESSFUL') {
        throw new Error(`data source ${id} delete failed: ${(resp.dataSource?.failureReasons ?? []).join('; ')}`);
      }
      return { IsComplete: false }; // still deleting
    } catch (e) {
      if (errorName(e) === 'ResourceNotFoundException') return { IsComplete: true };
      throw e;
    }
  }
  const resp = (await client.send(new GetDataSourceCommand({ knowledgeBaseId: kbId, dataSourceId: id }))) as DataSourceResponse;
  const status = resp.dataSource?.status;
  if (status === 'AVAILABLE') return { IsComplete: true, Data: { DataSourceId: id } };
  if (status === 'FAILED' || status === 'DELETE_UNSUCCESSFUL') {
    throw new Error(`data source ${id} entered ${status}: ${(resp.dataSource?.failureReasons ?? []).join('; ')}`);
  }
  return { IsComplete: false }; // CREATING / UPDATING → keep polling
}

// Region-pinned client built once at cold start (no network at construction, so import stays inert).
const client = new BedrockAgentClient({ region: REGION });

// Lambda entry points (Provider calls index.<handler>).
export const onEvent = (event: CustomResourceEvent): Promise<unknown> => handleEvent(event, client);
export const isComplete = (event: CustomResourceEvent): Promise<unknown> => checkComplete(event, client);
export const onDataSourceEvent = (event: DataSourceEvent): Promise<unknown> => handleDataSourceEvent(event, client);
export const isDataSourceComplete = (event: DataSourceEvent): Promise<unknown> => checkDataSourceComplete(event, client);
