// DynamoExactLookup tests: exercise the production ExactLookupPort adapter against a MOCK doc
// client so the BatchGet mapping + miss/failure semantics are proven with ZERO live AWS calls
// (ADR-0013). A live integration test against a real table is gate-blocked.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { DynamoExactLookup, type DocClient } from './dynamo-exact-lookup.js';
import type { Identifier } from '../../core/entities/entities.js';

const TABLE = 'exact-index';
const CFG = { tableName: TABLE };

function mockClient(handler: (input: any) => unknown): DocClient & { inputs: any[] } {
  const inputs: any[] = [];
  return {
    inputs,
    async send(command: any) {
      inputs.push(command.input);
      return handler(command.input);
    },
  };
}

const JIRA: Identifier = { kind: 'jira-key', value: 'PROJ-1234' };
const FLAG: Identifier = { kind: 'feature-flag', value: 'new_checkout_flag' };
const CONTRACT_FIXTURE = JSON.parse(
  readFileSync(new URL('../../../ingestion/tests/fixtures/exact_index_contract.json', import.meta.url), 'utf8'),
) as {
  identifier: Identifier;
  exact_row: { pk: string; exactEvidenceVersion: 1; text: string; title: string; sourceUri: string };
};

describe('DynamoExactLookup (mock client, no AWS calls)', () => {
  // Maps returned items back to their identifier via the composite pk, into ExactMatch evidence.
  it('resolves found identifiers to exact matches', async () => {
    const client = mockClient(() => ({
      Responses: {
        [TABLE]: [
          { pk: 'jira-key#PROJ-1234', exactEvidenceVersion: 1, text: 'PROJ-1234 is closed.', sourceUri: 's3://docs/jira.md', title: 'Jira' },
        ],
      },
    }));
    const res = await new DynamoExactLookup(client, CFG).lookup([JIRA]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value).toHaveLength(1);
      expect(res.value[0].identifier).toEqual(JIRA);
      expect(res.value[0].passage.text).toBe('PROJ-1234 is closed.');
      expect(res.value[0].passage.sourceUri).toBe('s3://docs/jira.md');
    }
    // composite key wiring
    expect(client.inputs[0].RequestItems[TABLE].Keys).toEqual([{ pk: 'jira-key#PROJ-1234' }]);
    // Withdrawn/deprecated docs have their exact rows deleted; a stale replica must not return one
    // as a `related` link (D-31, AGENTS.md rule 7). Same class as the freshness-gate control read.
    expect(client.inputs[0].RequestItems[TABLE].ConsistentRead).toBe(true);
  });

  it('consumes the answerable row emitted by the Python exact-index writer', async () => {
    const client = mockClient(() => ({ Responses: { [TABLE]: [CONTRACT_FIXTURE.exact_row] } }));
    const res = await new DynamoExactLookup(client, CFG).lookup([CONTRACT_FIXTURE.identifier]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value).toEqual([{
        identifier: CONTRACT_FIXTURE.identifier,
        passage: {
          text: CONTRACT_FIXTURE.exact_row.text,
          title: CONTRACT_FIXTURE.exact_row.title,
          sourceUri: CONTRACT_FIXTURE.exact_row.sourceUri,
        },
      }]);
    }
  });

  // A MISS (identifier not in the index) is OMITTED, not an error: the answer is generated either
  // way, and a miss only means no `related` link (D-53).
  it('omits identifiers that are not in the index (miss is not an error)', async () => {
    const client = mockClient(() => ({ Responses: { [TABLE]: [{ pk: 'jira-key#PROJ-1234', exactEvidenceVersion: 1, text: 'hit' }] } }));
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

  // A non-default partition-key attribute is read on BOTH request and response (previously the
  // response read a hardcoded `pk`, silently dropping all hits).
  it('honours a non-default partitionKeyName on request and response', async () => {
    const client = mockClient(() => ({ Responses: { [TABLE]: [{ identifierKey: 'jira-key#PROJ-1234', exactEvidenceVersion: 1, text: 'hit' }] } }));
    const res = await new DynamoExactLookup(client, { tableName: TABLE, partitionKeyName: 'identifierKey' }).lookup([JIRA]);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value).toHaveLength(1);
    expect(client.inputs[0].RequestItems[TABLE].Keys).toEqual([{ identifierKey: 'jira-key#PROJ-1234' }]);
  });

  // Matches are returned in REQUESTED order regardless of DynamoDB response order, so the
  // `related` links have a stable order.
  it('returns matches in requested order, not response order', async () => {
    const client = mockClient(() => ({
      Responses: {
        // deliberately reversed vs the request order [JIRA, FLAG]
        [TABLE]: [
          { pk: 'feature-flag#new_checkout_flag', exactEvidenceVersion: 1, text: 'flag' },
          { pk: 'jira-key#PROJ-1234', exactEvidenceVersion: 1, text: 'jira' },
        ],
      },
    }));
    const res = await new DynamoExactLookup(client, CFG).lookup([JIRA, FLAG]);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.map((m) => m.identifier)).toEqual([JIRA, FLAG]);
  });

  // A row that EXISTS but is missing `text` is a corrupt index entry → fail loudly, never link an
  // empty entry. D-98: the Router audits the message as `lookupFault`, so it must name the row.
  it('fails when a matched row is missing text, naming the row', async () => {
    const client = mockClient(() => ({ Responses: { [TABLE]: [{ pk: 'jira-key#PROJ-1234', exactEvidenceVersion: 1, sourceUri: 's3://x' }] } }));
    const res = await new DynamoExactLookup(client, CFG).lookup([JIRA]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.kind).toBe('lookup/backend-unavailable');
      expect(res.error.message).toContain('jira-key#PROJ-1234');
    }
  });

  it('rejects an unversioned legacy title-only row instead of treating it as evidence', async () => {
    const client = mockClient(() => ({
      Responses: { [TABLE]: [{ pk: 'jira-key#PROJ-1234', text: 'Legacy title' }] },
    }));
    const res = await new DynamoExactLookup(client, CFG).lookup([JIRA]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.kind).toBe('lookup/backend-unavailable');
      expect(res.error.message).toContain('jira-key#PROJ-1234');
    }
  });

  // Invariant #4: an SDK failure becomes a typed LookupError, never throws across the port.
  it('maps an SDK failure to lookup/backend-unavailable without throwing', async () => {
    const client: DocClient = {
      async send() {
        throw Object.assign(new Error('table gone'), { name: 'ResourceNotFoundException' });
      },
    };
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
