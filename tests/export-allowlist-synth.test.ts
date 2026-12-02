// The importer allowlists ship as JSON files in the Lambda package, written at synth time (D-121):
// Lambda env vars are capped at 4 KB in total, and 960 GitLab project paths join to about 47 KB.
// A company-size list synthesizes, stays out of the environment, and lands in the bundle.
import { describe, it, expect, afterAll, vi } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { Code } from 'aws-cdk-lib/aws-lambda';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import jsonata from 'jsonata';
import { definitions, simulate, type TaskCall } from './support/asl-simulator.js';

type Resource = { Type: string; Properties: Record<string, any> };

const projects = Array.from({ length: 960 }, (_, i) => `company/division-${i % 12}/team-${i % 40}/project-${String(i).padStart(4, '0')}`);
const spaces = Array.from({ length: 127 }, (_, i) => `~personal${String(i).padStart(3, '0')}0123456789abcdef`);

// Each synth writes a cloud assembly into its own outdir. Remove them all when the file ends.
const outdirs: string[] = [];
afterAll(() => {
  for (const dir of outdirs) rmSync(dir, { recursive: true, force: true });
});

function synth(context: Record<string, unknown>) {
  const outdir = mkdtempSync(join(tmpdir(), 'rag-synth-'));
  outdirs.push(outdir);
  const app = new App({ outdir, context });
  const template = Template.fromStack(buildIngestionStack(app, false)).toJSON() as { Resources: Record<string, Resource> };
  const functions = Object.values(template.Resources).filter((r) => r.Type === 'AWS::Lambda::Function' && r.Properties.Handler?.includes('_import.'));
  const byHandler = (handler: string) => functions.find((f) => f.Properties.Handler === handler)!;
  const bundleFile = (fn: Resource, name: string): string | undefined => {
    const hash = String(fn.Properties.Code.S3Key).replace(/\.zip$/, '');
    const path = join(outdir, `asset.${hash}`, name);
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  };
  return { byHandler, bundleFile, template };
}

describe('importer allowlists are bundled files, not env vars (D-121)', () => {
  const { byHandler, bundleFile } = synth({ gitlabProjects: projects.join(','), confluenceSpaces: spaces.join(',') });
  const gitlab = byHandler('gitlab_import.handler.lambda_handler');
  const confluence = byHandler('confluence_import.handler.lambda_handler');

  it('synthesises a 960-project list and a 127-space list', () => {
    expect(gitlab).toBeDefined();
    expect(confluence).toBeDefined();
  });

  it('keeps the lists out of the Lambda environment, which stays far below 4 KB', () => {
    for (const fn of [gitlab, confluence]) {
      const vars = fn.Properties.Environment.Variables as Record<string, unknown>;
      expect(Object.keys(vars)).not.toContain('ALLOWED_PROJECTS');
      expect(Object.keys(vars)).not.toContain('CONFLUENCE_SPACES');
      expect(JSON.stringify(vars)).not.toContain('project-0959');
      expect(JSON.stringify(vars)).not.toContain('~personal');
      expect(JSON.stringify(vars).length).toBeLessThan(4096);
    }
  });

  it('puts the exact project list in allowed-projects.json inside the GitLab bundle', () => {
    expect(JSON.parse(bundleFile(gitlab, 'allowed-projects.json')!)).toEqual(projects);
  });

  it('puts the exact space list in allowed-spaces.json inside the Confluence bundle', () => {
    expect(JSON.parse(bundleFile(confluence, 'allowed-spaces.json')!)).toEqual(spaces);
  });

  it('gives each importer only its own list', () => {
    expect(bundleFile(gitlab, 'allowed-spaces.json')).toBeUndefined();
    expect(bundleFile(confluence, 'allowed-projects.json')).toBeUndefined();
  });

  it('ships the Python source next to the list, so the loader finds the file beside `common/`', () => {
    expect(bundleFile(gitlab, 'common/allowlist.py')).toContain('def load_allowlist');
  });

  it('keeps tests and notes out of the bundle', () => {
    expect(bundleFile(gitlab, 'tests/test_allowlist.py')).toBeUndefined();
    expect(bundleFile(gitlab, 'README.md')).toBeUndefined();
  });

  it('changes the bundle hash when the list changes, so a list change redeploys the function', () => {
    const other = synth({ gitlabProjects: [...projects, 'company/extra'].join(','), confluenceSpaces: spaces.join(',') });
    const changed = other.byHandler('gitlab_import.handler.lambda_handler');
    expect(changed.Properties.Code.S3Key).not.toBe(gitlab.Properties.Code.S3Key);
  });

  it('ships no sync protocol contract: the scope worker reads no batch plan (D-260)', () => {
    for (const fn of [gitlab, confluence]) expect(bundleFile(fn, 'sync-protocol.contract.json')).toBeUndefined();
    expect(existsSync(join(__dirname, '..', 'ingestion', 'common', 'protocol.py'))).toBe(false);
  });

  it('uses the file names that the Python configs read', () => {
    expect(readFileSync(join(__dirname, '..', 'ingestion', 'gitlab_import', 'config.py'), 'utf8')).toContain('"allowed-projects.json"');
    expect(readFileSync(join(__dirname, '..', 'ingestion', 'confluence_import', 'config.py'), 'utf8')).toContain('"allowed-spaces.json"');
  });

  it('drops blank and repeated entries, keeping the first position', () => {
    const s = synth({ gitlabProjects: 'team/b, team/a ,team/b,,', confluenceSpaces: 'ENG' });
    expect(JSON.parse(s.bundleFile(s.byHandler('gitlab_import.handler.lambda_handler'), 'allowed-projects.json')!)).toEqual(['team/b', 'team/a']);
  });
});

// M2: the importer copies `ingestion/` to a temp folder before CDK stages it. CDK copies the folder
// into the cloud assembly inside the Lambda constructor, so the temp folder is dead after that call.
describe('the staged temp folder does not outlive the synth (M2, D-123)', () => {
  const stagedCount = (root: string) => readdirSync(root).filter((n) => n.startsWith('rag-import-asset-')).length;
  const hashes = (context: Record<string, unknown>) => {
    const s = synth(context);
    return ['gitlab_import', 'confluence_import'].map((n) => s.byHandler(`${n}.handler.lambda_handler`).Properties.Code.S3Key);
  };

  it('leaves no rag-import-asset folder after a synth, and the asset hash is the same as with the folder kept', () => {
    const root = mkdtempSync(join(tmpdir(), 'rag-m2-'));
    outdirs.push(root);
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = root; // os.tmpdir() reads TMPDIR on each call
    try {
      const context = { gitlabProjects: 'team/a', confluenceSpaces: 'ENG' };
      const cleaned = hashes(context);
      expect(stagedCount(root)).toBe(0);
      // With staging disabled, CDK points the Lambda at the temp folder itself, so it must stay.
      const kept = hashes({ ...context, 'aws:cdk:disable-asset-staging': true });
      expect(stagedCount(root)).toBe(2);
      expect(kept).toEqual(cleaned);
    } finally {
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
    }
  });

  it('removes the staged folder when the Lambda constructor throws', () => {
    const root = mkdtempSync(join(tmpdir(), 'rag-m2-'));
    outdirs.push(root);
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = root;
    try {
      // Code.fromAsset runs while the Lambda is built, after the folder is staged.
      const spy = vi.spyOn(Code, 'fromAsset').mockImplementation(() => {
        throw new Error('staging failed');
      });
      try {
        const app = new App({ outdir: mkdtempSync(join(root, 'out-')), context: { gitlabProjects: 'team/a', confluenceSpaces: 'ENG' } });
        expect(() => buildIngestionStack(app, false)).toThrow('staging failed');
      } finally {
        spy.mockRestore();
      }
      expect(stagedCount(root)).toBe(0);
    } finally {
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
    }
  });
});

// D-260 amended: 960 projects fit because each project is its own Standard child execution of a Distributed Map
// (its own history); the parent's history does not grow with the allowlist. Concurrency 5: Step Functions starts the
// next project whenever 1 of the 5 child executions ends. No batching and no custom scheduling in the definition.
describe('ImportSource with 960 projects at concurrency 5 (Distributed Map)', () => {
  const { template } = synth({
    gitlabProjects: projects.join(','), confluenceSpaces: spaces.join(','), sourceImport: JSON.stringify({ gitlab: { concurrency: 5 } }),
  });
  const def = Object.entries(definitions(Template.fromJSON(template))).find(([id]) => id.startsWith('ImportSource'))![1];

  // SelectSource holds each source's configuration in its Output expression (D2); evaluate it per source.
  const select = (source: string) => {
    const output = String(def.States.SelectSource!.Output);
    return jsonata(output.slice(2, -2)).evaluate({}, { states: { input: { source } } }) as Record<string, unknown>;
  };

  it('configures 1 Map item per project, Standard child executions and MaxConcurrency 5 from the source configuration', () => {
    expect(select('gitlab')).toMatchObject({ concurrency: 5, projectsOrSpaces: projects });
    expect(select('confluence')).toMatchObject({ concurrency: 1, projectsOrSpaces: spaces });
    const map = def.States.ImportProjectsOrSpaces!;
    expect(map.ItemProcessor!.ProcessorConfig).toEqual({ Mode: 'DISTRIBUTED', ExecutionType: 'STANDARD' });
    expect(map.MaxConcurrency).toBe('{% $states.input.concurrency %}');
    expect(Object.keys(map)).not.toContain('ItemBatcher');
  });

  it('gives every project exactly 1 child execution and sends 1 indexing request', () => {
    const r = simulate(def, (call: TaskCall) => {
      if (call.state === 'AcquireImport') return { Payload: { acquired: true } };
      if (call.state === 'ImportBatch') return { Payload: { status: 'complete', partial: false } };
      if (call.state === 'CleanupRemovedContent') return { Payload: { status: 'done', unrepaired: 0 } };
      return {};
    }, { input: { source: 'gitlab' }, maxSteps: 100_000 });
    const items = r.calls.filter((c) => c.state === 'ImportBatch').map((c) => (c.input as { Payload: { projectOrSpace: string } }).Payload.projectOrSpace);
    expect(items).toHaveLength(960);
    expect(new Set(items)).toEqual(new Set(projects));
    expect(r.end.state).toBe('RequestSent');
    expect(r.calls.filter((c) => c.state === 'SendIndexRequest')).toHaveLength(1);
  });
});
