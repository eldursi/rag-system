// Both importers run the shared ingestion engine, deployed once per source (D-50). The function
// logical ids are pinned on purpose: a changed id replaces the function and its log group. Each
// importer has its own role with only its own prefixes, secret and lock key, and its own alarm.
import { describe, it, expect } from 'vitest';
import { STATE_PREFIX as CONFLUENCE_STATE } from '../ingestion/core/confluence-content.js';
import { STATE_PREFIX as GITLAB_STATE } from '../ingestion/core/gitlab-content.js';
import { synthIngestion } from './support/synth.js';

type Resource = { Type: string; Properties: Record<string, unknown> };

const resources = (synthIngestion({ gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' }).toJSON() as
  { Resources: Record<string, Resource> }).Resources;
// The role's default policy, found by its id prefix: policy ids may change without replacing state.
const policyOf = (fnId: string): Resource | undefined => Object.entries(resources)
  .find(([id, r]) => r.Type === 'AWS::IAM::Policy' && id.startsWith(`${fnId.replace(/[0-9A-F]{8}$/, '')}ServiceRoleDefaultPolicy`))?.[1];

const IMPORTERS = [
  {
    source: 'gitlab',
    fn: 'GitLabImportFnFDB64264',
    alarm: 'GitLabImportErrorsAlarm',
    prefixes: ['/gitlab/*', `/${GITLAB_STATE}*`],
    secret: 'GitlabToken',
    otherPrefix: '/confluence/*',
    otherState: CONFLUENCE_STATE,
  },
  {
    source: 'confluence',
    fn: 'ConfluenceImportFn0EA6700B',
    alarm: 'ConfluenceImportErrorsAlarm',
    prefixes: ['/confluence/*', `/${CONFLUENCE_STATE}*`],
    secret: 'ConfluenceToken',
    otherPrefix: '/gitlab/*',
    otherState: GITLAB_STATE,
  },
] as const;

describe('shared ingestion engine: one deployment per source', () => {
  for (const e of IMPORTERS) {
    describe(e.source, () => {
      const fn = resources[e.fn];
      const policy = JSON.stringify(policyOf(e.fn)?.Properties ?? {});

      it('keeps its function logical ID, runtime, handler, timeout and environment source name', () => {
        expect(fn?.Type).toBe('AWS::Lambda::Function');
        expect(fn?.Properties.Runtime).toBe('nodejs24.x'); // ADR-0025
        expect(fn?.Properties.Handler).toBe('index.handler'); // the bundled entry file exports `handler`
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

  it('no importer writes a DynamoDB item: the exact index is retired (D-268)', () => {
    for (const { fn } of IMPORTERS) {
      const policy = JSON.stringify(policyOf(fn)!.Properties);
      expect(policy).not.toContain('ExactIndexTable');
      expect(policy).not.toMatch(/dynamodb:(PutItem|UpdateItem|DeleteItem|BatchWriteItem)/);
    }
  });

  it('ImportSource invokes exactly these two importers; IndexSource invokes none (ADR-0022)', () => {
    const machines = Object.entries(resources).filter(([, r]) => r.Type === 'AWS::StepFunctions::StateMachine');
    expect(machines).toHaveLength(2);
    for (const [id, machine] of machines) {
      const definition = JSON.stringify(machine.Properties.DefinitionString);
      const targets = [...new Set(definition.match(/[A-Za-z]*ImportFn[0-9A-F]{8}\b/g) ?? [])].sort();
      expect(targets, id).toEqual(id.startsWith('ImportSource') ? IMPORTERS.map((e) => e.fn).sort() : []);
    }
  });
});
