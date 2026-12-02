// The timing facts that CDK and Python share (ticket deepening-2026-12/10). Each number is read
// from its 1 home: the contract (`plan`), SYNC_TIMING (the Lambda timeout) and the 2 Python
// modules (`CHECKPOINT_EVERY_DOCUMENTS`, `COMPARE_MAX_PATHS`). A change to any of them that breaks
// a bound fails here.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Token } from 'aws-cdk-lib';
import syncProtocol from '../contracts/sync-protocol.contract.json' with { type: 'json' };
import { SYNC_TIMING } from '../infra/constructs/sync-timing.js';
import { timedOutBatchResult } from '../infra/constructs/sync-steps.js';
import { repoPath } from './support/repo.js';

// The 2 Python constants have no runtime link to TypeScript, so this reads their source line.
function pythonInt(file: string, name: string): number {
  const match = new RegExp(`^${name} = (\\d+)$`, 'm').exec(readFileSync(repoPath(file), 'utf8'));
  if (!match) throw new Error(`${name} not found in ${file}`);
  return Number(match[1]);
}

// GitLab: `read_file` is 1 request per document (gitlab_client.py), and a compared path that is in
// scope is fetched with 1 `read_file`. Each request waits for the rate limit (common/retry.py).
const GITLAB_CALLS_PER_DOCUMENT = 1;

interface Facts {
  batchBudgetSeconds: number;
  exporterLambdaTimeoutSeconds: number;
  gitlabCallsPerMinute: number;
  checkpointEveryDocuments: number;
  compareMaxPaths: number;
}

const FACTS: Facts = {
  batchBudgetSeconds: syncProtocol.plan.batchBudgetSeconds,
  exporterLambdaTimeoutSeconds: SYNC_TIMING.exporterLambdaTimeout.toSeconds(),
  gitlabCallsPerMinute: syncProtocol.plan.sources.gitlab.callsPerMinute,
  checkpointEveryDocuments: pythonInt('ingestion/common/engine.py', 'CHECKPOINT_EVERY_DOCUMENTS'),
  compareMaxPaths: pythonInt('ingestion/gitlab_export/adapter.py', 'COMPARE_MAX_PATHS'),
};

/** The broken bounds, by name. Empty: every bound holds. */
function brokenBounds(f: Facts): string[] {
  const secondsFor = (documents: number) => (documents * GITLAB_CALLS_PER_DOCUMENT * 60) / f.gitlabCallsPerMinute;
  const broken: string[] = [];
  if (f.batchBudgetSeconds * 2 !== f.exporterLambdaTimeoutSeconds) broken.push('budget is half the Lambda timeout');
  if (secondsFor(f.checkpointEveryDocuments) > f.batchBudgetSeconds) broken.push('1 checkpoint fits the batch budget');
  if (secondsFor(f.compareMaxPaths) > f.batchBudgetSeconds) broken.push('1 compare fits the batch budget');
  return broken;
}

describe('sync timing bounds', () => {
  it('reads the facts from their homes', () => {
    expect(FACTS).toEqual({
      batchBudgetSeconds: 450, exporterLambdaTimeoutSeconds: 900, gitlabCallsPerMinute: 80,
      checkpointEveryDocuments: 200, compareMaxPaths: 500,
    });
  });

  it('every bound holds: 450 s is half of 900 s; 200 documents take 150 s and 500 paths 375 s at 80 a minute', () => {
    expect(brokenBounds(FACTS)).toEqual([]);
  });

  it('a budget that is not half the Lambda timeout breaks the first bound', () => {
    expect(brokenBounds({ ...FACTS, batchBudgetSeconds: 600 })).toEqual(['budget is half the Lambda timeout']);
    expect(brokenBounds({ ...FACTS, exporterLambdaTimeoutSeconds: 600 })).toEqual(['budget is half the Lambda timeout']);
  });

  it('a checkpoint or a compare longer than the batch budget breaks its bound', () => {
    expect(brokenBounds({ ...FACTS, checkpointEveryDocuments: 601 })).toEqual(['1 checkpoint fits the batch budget']);
    expect(brokenBounds({ ...FACTS, compareMaxPaths: 601 })).toEqual(['1 compare fits the batch budget']);
    expect(brokenBounds({ ...FACTS, gitlabCallsPerMinute: 60 })).toEqual(['1 compare fits the batch budget']);
  });
});

describe('BatchTimedOut result', () => {
  it('has every exportBatch.out field of the contract, in contract order, with complete false and killed true (ADR-0022)', () => {
    const result = timedOutBatchResult(syncProtocol.actions.exportBatch.out);
    expect(Object.keys(result)).toEqual(syncProtocol.actions.exportBatch.out);
    // `index` is a JsonPath token; architecture/sync-machines runs the machine and pins its value.
    expect(Token.isUnresolved(result.index)).toBe(true);
    expect({ ...result, index: 'token' }).toEqual({ index: 'token', complete: false, heldBack: 0, stale: 0, killed: true });
  });

  it('refuses an out field it has no timeout value for', () => {
    expect(() => timedOutBatchResult([...syncProtocol.actions.exportBatch.out, 'newField'])).toThrow(/newField/);
  });
});
