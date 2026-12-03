// Added (no Python twin): the guards at the start of a batch refuse a call that does not match its checkpoint,
// before any write; and the S3 checkpoint store passes through every error that is not a lost race.
import { S3ServiceException } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { CheckpointStore } from '../aws/checkpoint-store.js';
import { claimCheckpoint } from '../core/checkpoint-claim.js';
import { importBatch } from '../core/engine-run.js';
import { emptyCheckpoint, encodeCheckpoint } from '../core/engine-state.js';
import { GitLabAdapter } from '../core/gitlab-adapter.js';
import { FakeGitLab, gitlabDoc } from './support/sources.js';
import { SingleCheckpoint, Store } from './support/stores.js';

const adapter = () => new GitLabAdapter(new FakeGitLab([gitlabDoc('a.md')]));

describe('BatchGuardsTest', () => {
  it('a project or space that is not configured is refused before any write', async () => {
    const checkpoints = new SingleCheckpoint();
    const claim = await claimCheckpoint(checkpoints, 'other', 'run', 'later');
    const store = new Store();
    await expect(importBatch(adapter(), store, 'other', claim, async () => {})).rejects.toMatchObject({ name: 'ImportRequestInvalid' });
    expect(store.objects.size).toBe(0);
  });

  it('a checkpoint that holds another project or space is refused before any write', async () => {
    const store = new Store();
    const entry = { key: 'gitlab/elsewhere/a.md', bodySha: 'x', metadataSha: 'y', version: '', label: '', parent: '' };
    for (const foreign of [
      { ...emptyCheckpoint(), entries: new Map([[entry.key, entry]]) },
      { ...emptyCheckpoint(), cursors: new Map([['gitlab/elsewhere/', { defaultBranch: 'main', sha: 's' }]]) },
      { ...emptyCheckpoint(), unreadable: new Map([['elsewhere', { projectOrSpace: 'elsewhere', reason: 'x', lastGoodSync: '' }]]) },
    ]) {
      const checkpoints = new SingleCheckpoint();
      await checkpoints.write('r', encodeCheckpoint(foreign), null);
      const claim = await claimCheckpoint(checkpoints, 'r', 'run', 'later');
      await expect(importBatch(adapter(), store, 'r', claim, async () => {})).rejects.toMatchObject({ name: 'ImportRequestInvalid' });
    }
    expect(store.objects.size).toBe(0);
  });
});

describe('CheckpointStorePassThroughTest', () => {
  const denied = () => new S3ServiceException({ name: 'AccessDenied', $fault: 'client', $metadata: { httpStatusCode: 403 } });

  it('a read error other than a missing key passes through', async () => {
    const s3 = { send: async () => { throw denied(); } } as never;
    await expect(new CheckpointStore(s3, 'b', 'gitlab').read('p')).rejects.toMatchObject({ name: 'AccessDenied' });
  });

  it('a delete error other than a lost race passes through', async () => {
    const s3 = { send: async () => { throw denied(); } } as never;
    await expect(new CheckpointStore(s3, 'b', 'gitlab').delete('p', '"1"')).rejects.toMatchObject({ name: 'AccessDenied' });
  });
});
