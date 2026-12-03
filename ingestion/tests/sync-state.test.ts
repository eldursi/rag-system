// Twin of test_sync_state.py. The saved sync state: 1 layout for every source (`encodeCheckpoint`,
// `decodeCheckpoint`). A state that does not parse stops the run: treating it as empty would forget
// which documents to mark removed.
import { describe, expect, it } from 'vitest';
import { INDEXED_PREFIXES } from '../../infra/config.js';
import { CONFLUENCE_SOURCE } from '../core/confluence-content.js';
import {
  CHECKPOINT_VERSION, StateCorruptError, decodeCheckpoint, emptyCheckpoint, encodeCheckpoint,
  type Cursor, type ImportCheckpoint,
} from '../core/engine-state.js';
import { GITLAB_SOURCE } from '../core/gitlab-content.js';

const GITLAB_STATE: ImportCheckpoint = {
  entries: new Map([['gitlab/team/a/x.md',
    { key: 'gitlab/team/a/x.md', bodySha: 'b1', metadataSha: 'm1', version: 'blob-1', label: 'x.md', parent: '' }]]),
  excluded: new Map([['gitlab/team/a/bad.md',
    { key: 'gitlab/team/a/bad.md', version: 'blob-2', reason: 'not UTF-8', projectOrSpace: 'team/a', path: 'bad.md' }]]),
  unreadable: new Map([['team/b', { projectOrSpace: 'team/b', reason: 'HTTP 404', lastGoodSync: '2026-11-17T03:00:00Z' }]]),
  cursors: new Map([['gitlab/team/a/', { defaultBranch: 'main', sha: 's1' }]]),
};
const CONFLUENCE_STATE: ImportCheckpoint = {
  entries: new Map([['confluence/ENG/1.html',
    { key: 'confluence/ENG/1.html', bodySha: 'b1', metadataSha: 'm1', version: '3', label: 'Runbook', parent: 'p0' }]]),
  excluded: new Map(),
  unreadable: new Map(),
  cursors: new Map<string, Cursor>([['confluence/ENG/', { spaceId: '99', deprecated: '1' }], ['confluence/OPS/', { spaceId: '98' }]]),
};

// The test edits the parsed JSON freely to break it.
type Payload = Record<string, any>;

const payload = (state: ImportCheckpoint): Payload => JSON.parse(encodeCheckpoint(state)) as Payload;

function broken(state: ImportCheckpoint, change: (p: Payload) => void): string {
  const raw = payload(state);
  change(raw);
  return JSON.stringify(raw);
}

describe('TestRoundTrip', () => {
  it('each source reads back what it wrote', () => {
    for (const [source, state] of [[GITLAB_SOURCE, GITLAB_STATE], [CONFLUENCE_SOURCE, CONFLUENCE_STATE]] as const) {
      expect(decodeCheckpoint(source, encodeCheckpoint(state)), source.name).toEqual(state);
    }
  });

  it('both sources write the same layout and field names', () => {
    const gitlab = payload(GITLAB_STATE);
    const confluence = payload(CONFLUENCE_STATE);
    expect(Object.keys(gitlab).filter((k) => k !== 'excluded' && k !== 'unreadable').sort()).toEqual(Object.keys(confluence).sort());
    expect(Object.keys(Object.values(gitlab.entries)[0] as object).sort())
      .toEqual(Object.keys(Object.values(confluence.entries)[0] as object).sort());
  });

  it('held back and stale records are absent when empty', () => {
    expect(Object.keys(payload(CONFLUENCE_STATE)).sort()).toEqual(['cursors', 'entries', 'version']);
  });

  it('no stored state is a first run', () => {
    expect(decodeCheckpoint(GITLAB_SOURCE, null)).toEqual(emptyCheckpoint());
  });

  it('each state prefix is its own folder outside every indexed prefix', () => {
    for (const source of [GITLAB_SOURCE, CONFLUENCE_SOURCE]) {
      expect(source.checkpointPrefix).toBe(`ingestion-state/${source.name}/`);
      expect(INDEXED_PREFIXES.some((p) => source.checkpointPrefix.startsWith(p))).toBe(false);
    }
  });
});

describe('TestFailsClosed', () => {
  it('a state that does not parse fails closed', () => {
    const cases: Record<string, string | Uint8Array> = {
      'not JSON': '{not json',
      'not UTF-8': new Uint8Array([0xff]),
      'another version': broken(GITLAB_STATE, (p) => { p.version = CHECKPOINT_VERSION + 1; }),
      'no version': broken(GITLAB_STATE, (p) => { delete p.version; }),
      'entries not an object': broken(GITLAB_STATE, (p) => { p.entries = []; }),
      'entry outside the prefix': broken(GITLAB_STATE, (p) => {
        p.entries['confluence/ENG/1.html'] = p.entries['gitlab/team/a/x.md'];
      }),
      'empty body sha': broken(GITLAB_STATE, (p) => { p.entries['gitlab/team/a/x.md'].body_sha = ''; }),
      'cursor missing a field': broken(GITLAB_STATE, (p) => { delete p.cursors['gitlab/team/a/'].sha; }),
      'cursor with an unknown field': broken(GITLAB_STATE, (p) => { p.cursors['gitlab/team/a/'].x = '1'; }),
      'held-back record outside the prefix': broken(GITLAB_STATE, (p) => {
        p.excluded['confluence/ENG/2.html'] = p.excluded['gitlab/team/a/bad.md'];
      }),
      'held-back documents under the old name': broken(GITLAB_STATE, (p) => {
        p.quarantined = p.excluded;
        delete p.excluded;
      }),
      'malformed unreadable record': broken(GITLAB_STATE, (p) => { p.unreadable['team/b'] = { reason: 1 }; }),
    };
    for (const [name, raw] of Object.entries(cases)) {
      expect(() => decodeCheckpoint(GITLAB_SOURCE, raw), name).toThrow(StateCorruptError);
      expect(() => decodeCheckpoint(GITLAB_SOURCE, raw), name).toThrow(/gitlab sync state.*refusing/);
    }
  });

  it('confluence refuses a wrong cursor', () => {
    for (const raw of [
      broken(CONFLUENCE_STATE, (p) => { p.cursors['confluence/ENG/'].spaceId = ''; }),
      broken(CONFLUENCE_STATE, (p) => { p.cursors['confluence/ENG/'].deprecated = 7; }),
    ]) {
      expect(() => decodeCheckpoint(CONFLUENCE_SOURCE, raw)).toThrow(StateCorruptError);
    }
  });

  it('the error carries its name', () => {
    // R6: the ops email and Step Functions see the error name; a bundle must not hide it.
    let caught: unknown;
    try {
      decodeCheckpoint(GITLAB_SOURCE, '{not json');
    } catch (e) {
      caught = e;
    }
    expect((caught as Error).name).toBe('StateCorruptError');
  });
});
