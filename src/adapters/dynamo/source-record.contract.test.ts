// The TypeScript half of `contracts/source-record.contract.json` (ticket 49, D-70). The Python half
// is `ingestion/tests/test_source_record.py`, which builds `watermark.example.item` from
// `watermark.example.commit` through the engine's writer.
//
// This drives the real reader (query admission) with the contract's item, so a rename on either
// side fails one of the two tests instead of silently closing (or opening) answering.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { DynamoFreshnessGate, type DocClient } from './dynamo-freshness-gate.js';

const CONTRACT = JSON.parse(
  readFileSync(new URL('../../../contracts/source-record.contract.json', import.meta.url), 'utf8'),
) as {
  partitionKey: string;
  watermark: {
    pkPrefix: string;
    attributes: string[];
    example: { commit: { source: string; indexedAt: string }; item: Record<string, unknown> };
  };
};

const { example } = CONTRACT.watermark;
const SOURCE = example.commit.source;
// One hour after the example run was indexed: inside the 28-hour window.
const NOW = Date.parse(example.commit.indexedAt) + 60 * 60 * 1_000;

function gateOver(item: Record<string, unknown>): DynamoFreshnessGate {
  const client: DocClient = {
    async send() {
      return { Responses: { control: [item] } };
    },
  };
  return new DynamoFreshnessGate(client, {
    tableName: 'control',
    requiredSources: [SOURCE],
    partitionKeyName: CONTRACT.partitionKey,
    now: () => NOW,
  });
}

describe('source-record contract: the TypeScript reader', () => {
  it('reads the key the Python writer writes', () => {
    expect(example.item[CONTRACT.partitionKey]).toBe(`${CONTRACT.watermark.pkPrefix}${SOURCE}`);
    expect(Object.keys(example.item).sort()).toEqual([...CONTRACT.watermark.attributes].sort());
  });

  it('admits the watermark item the Python writer produces', async () => {
    expect(await gateOver(example.item).authorizeAnswering()).toEqual({ ok: true, value: { decision: 'available' } });
  });

  // Every attribute the gate depends on is in the contract: dropping any one closes answering.
  for (const attribute of ['snapshotCapturedAt', 'indexedAt', 'jobId']) {
    it(`blocks when the contract attribute ${attribute} is missing`, async () => {
      expect(CONTRACT.watermark.attributes).toContain(attribute);
      const { [attribute]: _dropped, ...rest } = example.item;
      expect(await gateOver(rest).authorizeAnswering()).toEqual({
        ok: true,
        value: expect.objectContaining({ decision: 'blocked', cause: 'stale-or-unknown' }),
      });
    });
  }
});
