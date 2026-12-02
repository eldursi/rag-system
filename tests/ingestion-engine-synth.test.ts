// Both exporters run the shared ingestion engine, deployed once per source (D-50). The function
// logical ids are pinned on purpose: a changed id replaces the function and its log group. Each
// exporter has its own role with only its own prefixes, secret and lock key, and its own alarm.
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { synthIngestion } from './support/synth.js';

type Resource = { Type: string; Properties: Record<string, unknown> };

const resources = (synthIngestion({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' }).toJSON() as
  { Resources: Record<string, Resource> }).Resources;
// The role's default policy, found by its id prefix: policy ids may change without replacing state.
const policyOf = (fnId: string): Resource | undefined => Object.entries(resources)
  .find(([id, r]) => r.Type === 'AWS::IAM::Policy' && id.startsWith(`${fnId.replace(/[0-9A-F]{8}$/, '')}ServiceRoleDefaultPolicy`))?.[1];

// Each exporter's sync state key, read from the Python that writes it (D-175).
const stateKey = (file: string): string =>
  /^STATE_KEY = "([^"]+)"$/m.exec(readFileSync(new URL(`../ingestion/${file}`, import.meta.url), 'utf8'))![1]!;
const GITLAB_STATE = stateKey('gitlab_export/content.py');
const CONFLUENCE_STATE = stateKey('confluence_export/content.py');

const EXPORTERS = [
  {
    source: 'gitlab',
    fn: 'IngestionExportFnB87E49AE',
    handler: 'gitlab_export.handler.lambda_handler',
    alarm: 'IngestionExportErrorsAlarm',
    prefixes: ['/gitlab/*', `/${GITLAB_STATE.replace(/[^/]+$/, '*')}`],
    secret: 'GitlabToken',
    otherPrefix: '/confluence/*',
    otherState: CONFLUENCE_STATE,
  },
  {
    source: 'confluence',
    fn: 'ConfluenceIngestionExportFnF7FE3CAD',
    handler: 'confluence_export.handler.lambda_handler',
    alarm: 'ConfluenceIngestionExportErrorsAlarm',
    prefixes: ['/confluence/*', `/${CONFLUENCE_STATE.replace(/[^/]+$/, '*')}`],
    secret: 'ConfluenceToken',
    otherPrefix: '/gitlab/*',
    otherState: GITLAB_STATE,
  },
] as const;

describe('shared ingestion engine: one deployment per source', () => {
  for (const e of EXPORTERS) {
    describe(e.source, () => {
      const fn = resources[e.fn];
      const policy = JSON.stringify(policyOf(e.fn)?.Properties ?? {});

      it('keeps its function logical ID, handler, timeout and environment source name', () => {
        expect(fn?.Type).toBe('AWS::Lambda::Function');
        expect(fn?.Properties.Handler).toBe(e.handler);
        expect(fn?.Properties.Timeout).toBe(900); // D-96: the Lambda maximum, 15 minutes
        const vars = (fn?.Properties.Environment as { Variables: Record<string, unknown> }).Variables;
        expect(vars.SOURCE_NAME).toBe(e.source);
      });

      it('has its own role, granted only its own prefixes, secret and lock key', () => {
        expect(JSON.stringify(fn?.Properties.Role)).toContain(e.fn.replace(/[0-9A-F]{8}$/, 'ServiceRole'));
        for (const prefix of e.prefixes) expect(policy).toContain(prefix);
        expect(policy).not.toContain(e.otherPrefix);
        // Only its own sync state: not the shared prefix, not the other source's state object.
        expect(policy).not.toContain('/ingestion-state/*');
        expect(policy).not.toContain(e.otherState);
        expect(policy).toContain(e.secret);
        expect(policy).toContain(`"lock#${e.source}"`);
        expect(policy).not.toContain(`lock#${e.source === 'gitlab' ? 'confluence' : 'gitlab'}`);
      });

      it('keeps its own errors alarm', () => {
        const alarm = Object.entries(resources).find(
          ([id, r]) => r.Type === 'AWS::CloudWatch::Alarm' && id.startsWith(e.alarm),
        );
        expect(alarm, `no ${e.alarm}`).toBeDefined();
        expect(JSON.stringify(alarm![1].Properties.Dimensions)).toContain(e.fn);
      });
    });
  }

  it('only the GitLab exporter may write the exact index', () => {
    expect(JSON.stringify(policyOf(EXPORTERS[0].fn)!.Properties)).toContain('ExactIndexTable');
    expect(JSON.stringify(policyOf(EXPORTERS[1].fn)!.Properties)).not.toContain('ExactIndexTable');
  });

  it('ExportAll invokes exactly these two exporters; IngestSource invokes none (it uses sync_ingest, ADR-0022)', () => {
    const machines = Object.entries(resources).filter(([, r]) => r.Type === 'AWS::StepFunctions::StateMachine');
    expect(machines).toHaveLength(2);
    for (const [id, machine] of machines) {
      const definition = JSON.stringify(machine.Properties.DefinitionString);
      const targets = [...new Set(definition.match(/[A-Za-z]*ExportFn[0-9A-F]{8}\b/g) ?? [])].sort();
      expect(targets, id).toEqual(id.startsWith('ExportAll') ? EXPORTERS.map((e) => e.fn).sort() : []);
    }
  });
});
