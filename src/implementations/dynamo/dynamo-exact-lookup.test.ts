import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { DynamoExactLookup } from './dynamo-exact-lookup.js';
import type { Identifier } from '../../core/entities/entities.js';
import { failingClient, recordingClient as mockClient } from '../test-support/clients.js';

const TABLE = 'exact-index';
const CFG = { tableName: TABLE };
const JIRA: Identifier = { kind: 'jira-key', value: 'PROJ-1234' };
const FLAG: Identifier = { kind: 'feature-flag', value: 'new_checkout_flag' };
const fixture = JSON.parse(readFileSync(new URL('../../../ingestion/tests/fixtures/exact_index_contract.json', import.meta.url), 'utf8')) as {
  identifier: Identifier; exact_row: { pk: string; sk: string; title: string; sourceUri: string };
};

describe('DynamoExactLookup', () => {
  it('returns both documents for an identifier shared by two projects', async () => {
    const client = mockClient(() => ({ Items: [
      { pk: 'jira-key#PROJ-1234', sk: 'gitlab/a/doc.md', title: 'A', sourceUri: 'https://a' },
      { pk: 'jira-key#PROJ-1234', sk: 'gitlab/b/doc.md', title: 'B', sourceUri: 'https://b' },
    ] }));
    const res = await new DynamoExactLookup(client, CFG).lookup([JIRA]);
    expect(res).toEqual({ ok: true, value: [
      { identifier: JIRA, title: 'A', sourceUri: 'https://a' },
      { identifier: JIRA, title: 'B', sourceUri: 'https://b' },
    ] });
    expect(client.inputs[0]).toMatchObject({ TableName: TABLE, ConsistentRead: true, Limit: 3,
      ExpressionAttributeValues: { ':pk': 'jira-key#PROJ-1234' } });
  });

  it('consumes the Python exact-index writer contract', async () => {
    const client = mockClient(() => ({ Items: [fixture.exact_row] }));
    const res = await new DynamoExactLookup(client, CFG).lookup([fixture.identifier]);
    expect(res).toEqual({ ok: true, value: [{ identifier: fixture.identifier,
      title: fixture.exact_row.title, sourceUri: fixture.exact_row.sourceUri }] });
  });

  it('omits misses and preserves identifier order', async () => {
    const client = mockClient((input) => ({ Items: input.ExpressionAttributeValues[':pk'] === 'jira-key#PROJ-1234'
      ? [{ title: 'hit' }] : [] }));
    const res = await new DynamoExactLookup(client, CFG).lookup([JIRA, FLAG]);
    expect(res).toEqual({ ok: true, value: [{ identifier: JIRA, title: 'hit', sourceUri: undefined }] });
    expect(client.inputs).toHaveLength(2);
  });

  it('returns hits in the requested identifier order', async () => {
    const client = mockClient((input) => ({ Items: [{ title: input.ExpressionAttributeValues[':pk'] }] }));
    const res = await new DynamoExactLookup(client, CFG).lookup([FLAG, JIRA]);
    expect(res).toEqual({ ok: true, value: [
      { identifier: FLAG, title: 'feature-flag#new_checkout_flag', sourceUri: undefined },
      { identifier: JIRA, title: 'jira-key#PROJ-1234', sourceUri: undefined },
    ] });
  });

  it('deduplicates repeated identifiers', async () => {
    const client = mockClient(() => ({ Items: [] }));
    await new DynamoExactLookup(client, CFG).lookup([JIRA, JIRA]);
    expect(client.inputs).toHaveLength(1);
  });

  it('ignores extra fields in a row', async () => {
    const client = mockClient(() => ({ Items: [{ text: 'old body', exactEvidenceVersion: 1, title: 'Old', sourceUri: 's3://x' }] }));
    expect(await new DynamoExactLookup(client, CFG).lookup([JIRA])).toEqual({ ok: true,
      value: [{ identifier: JIRA, title: 'Old', sourceUri: 's3://x' }] });
  });

  it('maps an SDK failure to backend-unavailable', async () => {
    const res = await new DynamoExactLookup(failingClient('ResourceNotFoundException', 'table gone'), CFG).lookup([JIRA]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('lookup/backend-unavailable');
  });

  it('returns no matches without calling DynamoDB for no identifiers', async () => {
    const client = mockClient(() => ({ Items: [] }));
    expect(await new DynamoExactLookup(client, CFG).lookup([])).toEqual({ ok: true, value: [] });
    expect(client.inputs).toHaveLength(0);
  });
});
