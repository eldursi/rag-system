// Custom-resource handler for ManagedKbConstruct (invariant #9, ADR/01 §3). CloudFormation has no
// native managed-vector-store KB type (fact-checked 2026-06-22: AWS::Bedrock::KnowledgeBase still
// only supports OpenSearch/Aurora/S3Vectors/Pinecone/Neptune/RDS), so we provision the Managed KB
// via the SDK behind a CDK custom-resource Provider.
//
// Plain .mjs (NOT bundled): the Lambda Node 20 runtime ships @aws-sdk v3, so this imports the
// control-plane client directly — keeping `cdk synth` free of an esbuild bundling step.
//
// Two exports drive the Provider's async lifecycle:
//   onEvent     — kicks off Create/Update/Delete, returns the PhysicalResourceId (the KB id)
//   isComplete  — polls GetKnowledgeBase until ACTIVE (create/update) or gone (delete)
// Shapes verified against @aws-sdk/client-bedrock-agent 3.1073.0.
import {
  BedrockAgentClient,
  CreateKnowledgeBaseCommand,
  GetKnowledgeBaseCommand,
  DeleteKnowledgeBaseCommand,
  UpdateKnowledgeBaseCommand,
} from '@aws-sdk/client-bedrock-agent';

// type=MANAGED + embeddingModelType=MANAGED → no storageConfiguration required. One definition
// reused by Create and Update so they cannot drift.
const MANAGED_KB_CONFIG = {
  type: 'MANAGED',
  managedKnowledgeBaseConfiguration: { embeddingModelType: 'MANAGED' },
};

const REGION = process.env.AWS_REGION ?? 'eu-west-1'; // invariant #1
const client = new BedrockAgentClient({ region: REGION });

// onEvent: start the lifecycle operation. Returns fast; isComplete does the waiting.
export async function onEvent(event) {
  const props = event.ResourceProperties ?? {};
  if (event.RequestType === 'Create') {
    const resp = await client.send(
      new CreateKnowledgeBaseCommand({
        // clientToken makes create idempotent: a Lambda/Provider retry after a service-side create
        // but before we return won't duplicate/orphan a KB. RequestId is stable across retries of
        // this CFN request (Codex infra review, High).
        clientToken: event.RequestId,
        name: props.name,
        roleArn: props.roleArn,
        knowledgeBaseConfiguration: MANAGED_KB_CONFIG,
      }),
    );
    const id = resp.knowledgeBase?.knowledgeBaseId;
    if (!id) throw new Error('CreateKnowledgeBase returned no knowledgeBaseId');
    return { PhysicalResourceId: id, Data: { KnowledgeBaseId: id } };
  }
  if (event.RequestType === 'Update') {
    // Apply name/role changes rather than silently no-op'ing (Codex infra review). If the API
    // rejects an unsupported change it throws → the CFN update fails visibly instead of lying.
    await client.send(
      new UpdateKnowledgeBaseCommand({
        knowledgeBaseId: event.PhysicalResourceId,
        name: props.name,
        roleArn: props.roleArn,
        knowledgeBaseConfiguration: MANAGED_KB_CONFIG,
      }),
    );
    return { PhysicalResourceId: event.PhysicalResourceId, Data: { KnowledgeBaseId: event.PhysicalResourceId } };
  }
  if (event.RequestType === 'Delete') {
    try {
      await client.send(new DeleteKnowledgeBaseCommand({ knowledgeBaseId: event.PhysicalResourceId }));
    } catch (e) {
      // Already gone / never created → treat delete as done (idempotent).
      if (e?.name !== 'ResourceNotFoundException') throw e;
    }
    return { PhysicalResourceId: event.PhysicalResourceId };
  }
  throw new Error(`unsupported RequestType: ${event.RequestType}`);
}

// isComplete: poll until the KB reaches a terminal state. The Provider re-invokes this on an
// interval until IsComplete=true (or its total timeout elapses).
export async function isComplete(event) {
  const id = event.PhysicalResourceId;
  if (event.RequestType === 'Delete') {
    try {
      const resp = await client.send(new GetKnowledgeBaseCommand({ knowledgeBaseId: id }));
      // Fail fast on a terminal delete failure instead of polling to the Provider timeout (Codex infra review).
      if (resp.knowledgeBase?.status === 'DELETE_UNSUCCESSFUL') {
        throw new Error(`knowledge base ${id} delete failed: ${(resp.knowledgeBase?.failureReasons ?? []).join('; ')}`);
      }
      return { IsComplete: false }; // still deleting
    } catch (e) {
      if (e?.name === 'ResourceNotFoundException') return { IsComplete: true };
      throw e;
    }
  }
  // Create / Update: wait for ACTIVE; fail loudly on a terminal failure.
  const resp = await client.send(new GetKnowledgeBaseCommand({ knowledgeBaseId: id }));
  const status = resp.knowledgeBase?.status;
  if (status === 'ACTIVE') return { IsComplete: true, Data: { KnowledgeBaseId: id } };
  if (status === 'FAILED' || status === 'DELETE_UNSUCCESSFUL' || status === 'UPDATE_UNSUCCESSFUL') {
    throw new Error(`knowledge base ${id} entered ${status}: ${(resp.knowledgeBase?.failureReasons ?? []).join('; ')}`);
  }
  return { IsComplete: false }; // CREATING → keep polling
}
