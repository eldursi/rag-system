// DynamoExactLookup against a mock client: the BatchGet mapping and miss versus failure.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { DynamoExactLookup } from './dynamo-exact-lookup.js';
import type { Identifier } from '../../core/entities/entities.js';
import { failingClient, recordingClient as mockClient } from '../test-support/clients.js';

const TABLE = 'exact-index';
const CFG = { tableName: TABLE };

const JIRA: Identifier = { kind: 'jira-key', value: 'PROJ-1234' };
const FLAG: Identifier = { kind: 'feature-flag', value: 'new_checkout_flag' };
const CONTRACT_FIXTURE = JSON.parse(
  readFileSync(new URL('../../../ingestion/tests/fixtures/exact_index_contract.json', import.meta.url), 'utf8'),
) as {
  identifier: Identifier;
  exact_row: { pk: string; title: string; sourceUri: string };
};

describe('DynamoExactLookup (mock client, no AWS calls)', () => {
  // Maps returned items back to their identifier via the composite pk, into a title and a link.
  it('resolves found identifiers to exact matches', async () => {
    const client = mockClient(() => ({
      Responses: {
        [TABLE]: [
          { pk: 'jira-key#PROJ-1234', sourceUri: 's3://docs/jira.md', title: 'Jira' },
        ],
      },
    }));
    const res = await new DynamoExactLookup(client, CFG).lookup([JIRA]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value).toHaveLength(1);
      expect(res.value[0].identifier).toEqual(JIRA);
      expect(res.value[0].title).toBe('Jira');
      expect(res.value[0].sourceUri).toBe('s3://docs/jira.md');
    }
    // composite key wiring
    expect(client.inputs[0].RequestItems[TABLE].Keys).toEqual([{ pk: 'jira-key#PROJ-1234' }]);
    // Withdrawn documents have their exact rows deleted; a stale replica must not return one.
    expect(client.inputs[0].RequestItems[TABLE].ConsistentRead).toBe(true);
  });

  it('consumes the row emitted by the Python exact-index writer', async () => {
    const client = mockClient(() => ({ Responses: { [TABLE]: [CONTRACT_FIXTURE.exact_row] } }));
    const res = await new DynamoExactLookup(client, CFG).lookup([CONTRACT_FIXTURE.identifier]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value).toEqual([{
        identifier: CONTRACT_FIXTURE.identifier,
        title: CONTRACT_FIXTURE.exact_row.title,
        sourceUri: CONTRACT_FIXTURE.exact_row.sourceUri,
      }]);
    }
  });

  it('omits identifiers that are not in the index (miss is not an error)', async () => {
    const client = mockClient(() => ({ Responses: { [TABLE]: [{ pk: 'jira-key#PROJ-1234', title: 'hit' }] } }));
    const res = await new DynamoExactLookup(client, CFG).lookup([JIRA, FLAG]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.map((m) => m.identifier)).toEqual([JIRA]); // FLAG simply absent
    }
  });

  // Dedupes repeated identifiers (BatchGet rejects duplicate keys).
  it('dedupes repeated identifiers into one key', async () => {
    const client = mockClient(() => ({ Responses: { [TABLE]: [] } }));
    await new DynamoExactLookup(client, CFG).lookup([JIRA, JIRA]);
    expect(client.inputs[0].RequestItems[TABLE].Keys).toEqual([{ pk: 'jira-key#PROJ-1234' }]);
  });

  // Unprocessed keys (throttling/partial) => backend-unavailable, not silent misses.
  it('returns backend-unavailable when DynamoDB reports unprocessed keys', async () => {
    const client = mockClient(() => ({ Responses: { [TABLE]: [] }, UnprocessedKeys: { [TABLE]: { Keys: [{ pk: 'jira-key#PROJ-1234' }] } } }));
    const res = await new DynamoExactLookup(client, CFG).lookup([JIRA]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('lookup/backend-unavailable');
  });

  // Matches are returned in REQUESTED order regardless of DynamoDB response order, so the
  // `related` links have a stable order.
  it('returns matches in requested order, not response order', async () => {
    const client = mockClient(() => ({
      Responses: {
        // deliberately reversed vs the request order [JIRA, FLAG]
        [TABLE]: [
          { pk: 'feature-flag#new_checkout_flag', title: 'flag' },
          { pk: 'jira-key#PROJ-1234', title: 'jira' },
        ],
      },
    }));
    const res = await new DynamoExactLookup(client, CFG).lookup([JIRA, FLAG]);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.map((m) => m.identifier)).toEqual([JIRA, FLAG]);
  });

  // Rows written before D-209 still carry `text` and `exactEvidenceVersion`; the reader ignores both.
  it('reads an older row that still carries text and a version', async () => {
    const client = mockClient(() => ({
      Responses: { [TABLE]: [{ pk: 'jira-key#PROJ-1234', exactEvidenceVersion: 1, text: 'old body', sourceUri: 's3://x', title: 'Old' }] },
    }));
    const res = await new DynamoExactLookup(client, CFG).lookup([JIRA]);
    expect(res).toEqual({ ok: true, value: [{ identifier: JIRA, title: 'Old', sourceUri: 's3://x' }] });
  });

  it('maps an SDK failure to lookup/backend-unavailable without throwing', async () => {
    const client = failingClient('ResourceNotFoundException', 'table gone');
    const res = await new DynamoExactLookup(client, CFG).lookup([JIRA]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('lookup/backend-unavailable');
  });

  // Empty identifier list short-circuits without a call.
  it('returns an empty result without calling DynamoDB for no identifiers', async () => {
    const client = mockClient(() => ({ Responses: { [TABLE]: [] } }));
    const res = await new DynamoExactLookup(client, CFG).lookup([]);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value).toEqual([]);
    expect(client.inputs).toHaveLength(0);
  });
});
