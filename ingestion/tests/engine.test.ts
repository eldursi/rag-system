// The shared import handler `runImport`: it reads the region once and fails fast on a missing variable.
import { describe, expect, it } from 'vitest';
import { ConfigError } from '../core/config.js';
import { runImport } from '../handlers/run-import.js';

describe('TestSharedHandler', () => {
  // runImport runs 1 project or space call; the region is read once, here.
  async function sessionRegion(env: Record<string, string>): Promise<string> {
    const regions: string[] = [];
    const createClients = (region: string) => {
      regions.push(region);
      throw new Error('stop after the clients');
    };
    const full = { SOURCE_NAME: 'gitlab', S3_BUCKET: 'b', SYSTEM_STATE_TABLE_NAME: 't', REQUESTS_PER_MINUTE: '60', ...env };
    await expect(runImport({}, { awsRequestId: 'x', getRemainingTimeInMillis: () => 0 }, full, async () => {
      throw new Error('not reached');
    }, { createClients })).rejects.toThrow('stop after the clients');
    return regions[0]!;
  }

  it('region defaults to eu-west-1', async () => {
    // Root AGENTS.md rule 1; the shared handler is the one reader of AWS_REGION.
    expect(await sessionRegion({})).toBe('eu-west-1');
  });

  it('region is overridable', async () => {
    expect(await sessionRegion({ AWS_REGION: 'eu-central-1' })).toBe('eu-central-1');
  });

  // Added: a missing SOURCE_NAME fails at cold start with a named error.
  it('a missing required variable fails with ConfigError', async () => {
    const createClients = () => ({ s3: {} as never, dynamo: {} as never, secrets: {} as never });
    await expect(runImport({}, { awsRequestId: 'x', getRemainingTimeInMillis: () => 0 }, {}, async () => {
      throw new Error('not reached');
    }, { createClients })).rejects.toBeInstanceOf(ConfigError);
  });
});
