// Unit tests for the Managed KB custom-resource handler lifecycle (infra/lambdas/managed-kb).
// Exercises the client-INJECTED core (handleEvent / checkComplete) against a fake bedrock-agent
// client so Create/Update/Delete + async status polling are proven with ZERO live AWS (ADR-0013).
import { describe, it, expect } from 'vitest';
import {
  handleEvent,
  checkComplete,
  handleDataSourceEvent,
  checkDataSourceComplete,
  type CustomResourceEvent,
  type DataSourceEvent,
  type KbClient,
} from '../infra/lambdas/managed-kb/index.js';

type Handler = (commandName: string, input: Record<string, unknown>) => unknown;

// Fake client: dispatches by SDK command class name, records calls, and lets a handler return or
// throw to simulate the service. A thrown value with a `name` mimics an SDK exception.
function fakeClient(handler: Handler): KbClient & { calls: { name: string; input: Record<string, unknown> }[] } {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  return {
    calls,
    async send(command: unknown) {
      const name = (command as { constructor: { name: string } }).constructor.name;
      const input = (command as { input: Record<string, unknown> }).input;
      calls.push({ name, input });
      return handler(name, input);
    },
  };
}

const awsError = (name: string): Error => Object.assign(new Error(name), { name });

const create: CustomResourceEvent = {
  RequestType: 'Create',
  RequestId: 'req-1',
  ResourceProperties: { name: 'rag-kb', roleArn: 'arn:aws:iam::111122223333:role/kb' },
};

describe('managed-kb handleEvent (onEvent core)', () => {
  it('creates a KB idempotently (clientToken=RequestId) and returns its id', async () => {
    const client = fakeClient((name) => {
      if (name === 'CreateKnowledgeBaseCommand') return { knowledgeBase: { knowledgeBaseId: 'kb-123' } };
      throw new Error(`unexpected ${name}`);
    });
    const res = await handleEvent(create, client);
    expect(res).toEqual({ PhysicalResourceId: 'kb-123', Data: { KnowledgeBaseId: 'kb-123' } });
    const input = client.calls[0].input;
    expect(input.clientToken).toBe('req-1'); // stable across CFN retries -> no orphaned KB
    expect(input.name).toBe('rag-kb');
    expect(input.roleArn).toBe('arn:aws:iam::111122223333:role/kb');
    // Assert the FULL managed config, not just `type`: MANAGED embedding + NO storageConfiguration
    // (a managed vector store brings its own) — a regression dropping either would break create.
    expect(input.knowledgeBaseConfiguration).toEqual({
      type: 'MANAGED',
      managedKnowledgeBaseConfiguration: { embeddingModelType: 'MANAGED' },
    });
    expect(input.storageConfiguration).toBeUndefined();
  });

  it('throws if CreateKnowledgeBase returns no id', async () => {
    const client = fakeClient(() => ({ knowledgeBase: {} }));
    await expect(handleEvent(create, client)).rejects.toThrow(/no knowledgeBaseId/);
  });

  it('applies an Update against the existing KB id', async () => {
    const client = fakeClient(() => ({}));
    const res = await handleEvent(
      { RequestType: 'Update', RequestId: 'r', PhysicalResourceId: 'kb-9', ResourceProperties: { name: 'n', roleArn: 'a' } },
      client,
    );
    expect(res).toEqual({ PhysicalResourceId: 'kb-9', Data: { KnowledgeBaseId: 'kb-9' } });
    expect(client.calls[0].name).toBe('UpdateKnowledgeBaseCommand');
    const input = client.calls[0].input;
    expect(input.knowledgeBaseId).toBe('kb-9');
    // Assert name/role/config are actually applied (would pass vacuously if only id were checked).
    expect(input.name).toBe('n');
    expect(input.roleArn).toBe('a');
    expect(input.knowledgeBaseConfiguration).toEqual({
      type: 'MANAGED',
      managedKnowledgeBaseConfiguration: { embeddingModelType: 'MANAGED' },
    });
  });

  it('deletes the KB and treats ResourceNotFound as already-deleted (idempotent)', async () => {
    const sent: string[] = [];
    const client = fakeClient((name) => {
      sent.push(name);
      throw awsError('ResourceNotFoundException');
    });
    const res = await handleEvent({ RequestType: 'Delete', RequestId: 'r', PhysicalResourceId: 'kb-7' }, client);
    expect(res).toEqual({ PhysicalResourceId: 'kb-7' });
    expect(sent).toEqual(['DeleteKnowledgeBaseCommand']);
  });

  it('rethrows a non-NotFound delete error (never reports a failed delete as done)', async () => {
    const client = fakeClient(() => {
      throw awsError('ThrottlingException');
    });
    await expect(handleEvent({ RequestType: 'Delete', RequestId: 'r', PhysicalResourceId: 'kb-7' }, client)).rejects.toThrow(
      /ThrottlingException/,
    );
  });

  it('throws on an unsupported RequestType', async () => {
    const client = fakeClient(() => ({}));
    await expect(handleEvent({ RequestType: 'Frobnicate', RequestId: 'r' }, client)).rejects.toThrow(/unsupported RequestType/);
  });

  it('throws when Update/Delete arrive without a PhysicalResourceId', async () => {
    const client = fakeClient(() => ({}));
    await expect(handleEvent({ RequestType: 'Update', RequestId: 'r' }, client)).rejects.toThrow(/PhysicalResourceId/);
    await expect(handleEvent({ RequestType: 'Delete', RequestId: 'r' }, client)).rejects.toThrow(/PhysicalResourceId/);
  });
});

describe('managed-kb checkComplete (isComplete core)', () => {
  const poll = (RequestType: string): CustomResourceEvent => ({ RequestType, RequestId: 'r', PhysicalResourceId: 'kb-1' });

  it('reports complete when a created KB is ACTIVE', async () => {
    const client = fakeClient(() => ({ knowledgeBase: { status: 'ACTIVE' } }));
    expect(await checkComplete(poll('Create'), client)).toEqual({ IsComplete: true, Data: { KnowledgeBaseId: 'kb-1' } });
  });

  it('keeps polling while a KB is still CREATING', async () => {
    const client = fakeClient(() => ({ knowledgeBase: { status: 'CREATING' } }));
    expect(await checkComplete(poll('Create'), client)).toEqual({ IsComplete: false });
  });

  it('fails fast on a terminal FAILED status with its failure reasons', async () => {
    const client = fakeClient(() => ({ knowledgeBase: { status: 'FAILED', failureReasons: ['bad model'] } }));
    await expect(checkComplete(poll('Create'), client)).rejects.toThrow(/entered FAILED: bad model/);
  });

  it('reports complete when an updated KB is ACTIVE', async () => {
    const client = fakeClient(() => ({ knowledgeBase: { status: 'ACTIVE' } }));
    expect(await checkComplete(poll('Update'), client)).toEqual({ IsComplete: true, Data: { KnowledgeBaseId: 'kb-1' } });
  });

  it('keeps polling while an update is UPDATING', async () => {
    const client = fakeClient(() => ({ knowledgeBase: { status: 'UPDATING' } }));
    expect(await checkComplete(poll('Update'), client)).toEqual({ IsComplete: false });
  });

  it('fails fast on a terminal UPDATE_UNSUCCESSFUL status', async () => {
    const client = fakeClient(() => ({ knowledgeBase: { status: 'UPDATE_UNSUCCESSFUL', failureReasons: ['conflict'] } }));
    await expect(checkComplete(poll('Update'), client)).rejects.toThrow(/entered UPDATE_UNSUCCESSFUL: conflict/);
  });

  it('rethrows a non-NotFound error while polling a delete (never reports a failed poll as done)', async () => {
    const client = fakeClient(() => {
      throw awsError('ThrottlingException');
    });
    await expect(checkComplete(poll('Delete'), client)).rejects.toThrow(/ThrottlingException/);
  });

  it('reports delete complete when the KB is gone (ResourceNotFound)', async () => {
    const client = fakeClient(() => {
      throw awsError('ResourceNotFoundException');
    });
    expect(await checkComplete(poll('Delete'), client)).toEqual({ IsComplete: true });
  });

  it('keeps polling while a delete is in progress', async () => {
    const client = fakeClient(() => ({ knowledgeBase: { status: 'DELETING' } }));
    expect(await checkComplete(poll('Delete'), client)).toEqual({ IsComplete: false });
  });

  it('fails fast when a delete is terminal-unsuccessful', async () => {
    const client = fakeClient(() => ({ knowledgeBase: { status: 'DELETE_UNSUCCESSFUL', failureReasons: ['in use'] } }));
    await expect(checkComplete(poll('Delete'), client)).rejects.toThrow(/delete failed: in use/);
  });

  it('throws when polling without a PhysicalResourceId', async () => {
    const client = fakeClient(() => ({}));
    await expect(checkComplete({ RequestType: 'Create', RequestId: 'r' }, client)).rejects.toThrow(/PhysicalResourceId/);
  });
});

describe('managed-kb data source handleDataSourceEvent', () => {
  const createDs: DataSourceEvent = {
    RequestType: 'Create',
    RequestId: 'req-ds',
    ResourceProperties: {
      knowledgeBaseId: 'kb-1',
      name: 'rag-s3',
      bucketName: 'corpus',
      bucketOwnerAccountId: '111122223333',
      inclusionPrefixes: ['gitlab/'],
    },
  };

  it('creates a MANAGED_KNOWLEDGE_BASE_CONNECTOR S3 data source and returns its id', async () => {
    const client = fakeClient((name) => {
      if (name === 'CreateDataSourceCommand') return { dataSource: { dataSourceId: 'ds-9' } };
      throw new Error(`unexpected ${name}`);
    });
    const res = await handleDataSourceEvent(createDs, client);
    expect(res).toEqual({ PhysicalResourceId: 'ds-9', Data: { DataSourceId: 'ds-9' } });
    const input = client.calls[0].input as Record<string, any>;
    expect(input.knowledgeBaseId).toBe('kb-1');
    expect(input.clientToken).toBe('req-ds');
    expect(input.dataSourceConfiguration.type).toBe('MANAGED_KNOWLEDGE_BASE_CONNECTOR');
    // Live-confirmed S3 connector shape: type/version + connectionConfiguration.bucketName +
    // filterConfiguration.inclusionPrefixes (NOT a bucketArn, NOT prefixes at the top level).
    expect(input.dataSourceConfiguration.managedKnowledgeBaseConnectorConfiguration.connectorParameters).toEqual({
      type: 'S3',
      version: '1',
      connectionConfiguration: { bucketName: 'corpus', bucketOwnerAccountId: '111122223333' },
      filterConfiguration: { inclusionPrefixes: ['gitlab/'] },
    });
  });

  it('throws if Create has no bucketName or response has no id', async () => {
    const noBucket = { ...createDs, ResourceProperties: { knowledgeBaseId: 'kb-1', name: 'x' } };
    await expect(handleDataSourceEvent(noBucket, fakeClient(() => ({})))).rejects.toThrow(/bucketName/);
    await expect(handleDataSourceEvent(createDs, fakeClient(() => ({ dataSource: {} })))).rejects.toThrow(/no dataSourceId/);
  });

  it('throws if knowledgeBaseId is missing', async () => {
    await expect(
      handleDataSourceEvent({ RequestType: 'Create', RequestId: 'r', ResourceProperties: { bucketName: 'a' } }, fakeClient(() => ({}))),
    ).rejects.toThrow(/knowledgeBaseId/);
  });

  it('deletes the data source idempotently (ResourceNotFound swallowed)', async () => {
    const client = fakeClient(() => {
      throw awsError('ResourceNotFoundException');
    });
    const res = await handleDataSourceEvent(
      { RequestType: 'Delete', RequestId: 'r', PhysicalResourceId: 'ds-9', ResourceProperties: { knowledgeBaseId: 'kb-1' } },
      client,
    );
    expect(res).toEqual({ PhysicalResourceId: 'ds-9' });
  });
});

describe('managed-kb data source checkDataSourceComplete', () => {
  const poll = (RequestType: string): DataSourceEvent => ({
    RequestType,
    RequestId: 'r',
    PhysicalResourceId: 'ds-1',
    ResourceProperties: { knowledgeBaseId: 'kb-1' },
  });

  it('reports complete when AVAILABLE', async () => {
    const client = fakeClient(() => ({ dataSource: { status: 'AVAILABLE' } }));
    expect(await checkDataSourceComplete(poll('Create'), client)).toEqual({ IsComplete: true, Data: { DataSourceId: 'ds-1' } });
  });

  it('keeps polling while CREATING', async () => {
    const client = fakeClient(() => ({ dataSource: { status: 'CREATING' } }));
    expect(await checkDataSourceComplete(poll('Create'), client)).toEqual({ IsComplete: false });
  });

  it('fails fast on FAILED', async () => {
    const client = fakeClient(() => ({ dataSource: { status: 'FAILED', failureReasons: ['bad bucket'] } }));
    await expect(checkDataSourceComplete(poll('Create'), client)).rejects.toThrow(/entered FAILED: bad bucket/);
  });

  it('reports delete complete on ResourceNotFound', async () => {
    const client = fakeClient(() => {
      throw awsError('ResourceNotFoundException');
    });
    expect(await checkDataSourceComplete(poll('Delete'), client)).toEqual({ IsComplete: true });
  });
});
