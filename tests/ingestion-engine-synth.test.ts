// Ticket 27 (D-50): both exporters run on the shared ingestion engine, deployed once per source.
// Moving the Python into one engine must not move anything AWS can see: each exporter keeps its
// logical ID (a changed ID replaces the function and its stateful DLQ and log group), its own
// role with only its own prefixes, secret and lease key, its timeout and alarm, and the sync
// machines (ExportAll, IngestAll; design 69, D-133) invoke the same two functions.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';

type Resource = { Type: string; Properties: Record<string, unknown> };

const template = Template.fromStack(
  buildIngestionStack(new App({ context: { gitlabProjects: 'team/repo-a', confluenceSpaces: 'ENG' } }), false),
).toJSON() as { Resources: Record<string, Resource> };
const resources = template.Resources;

const EXPORTERS = [
  {
    source: 'gitlab',
    fn: 'IngestionExportFnB87E49AE',
    handler: 'gitlab_export.handler.lambda_handler',
    policy: 'IngestionExportFnServiceRoleDefaultPolicy884E53CB',
    alarm: 'IngestionExportErrorsAlarm',
    prefixes: ['/gitlab/*', '/ingestion-state/*'],
    secret: 'GitlabToken',
    otherPrefix: '/confluence/*',
  },
  {
    source: 'confluence',
    fn: 'ConfluenceIngestionExportFnF7FE3CAD',
    handler: 'confluence_export.handler.lambda_handler',
    policy: 'ConfluenceIngestionExportFnServiceRoleDefaultPolicyCB3C1912',
    alarm: 'ConfluenceIngestionExportErrorsAlarm',
    prefixes: ['/confluence/*', '/ingestion-state/*'],
    secret: 'ConfluenceToken',
    otherPrefix: '/gitlab/*',
  },
] as const;

describe('shared ingestion engine: one deployment per source (ticket 27)', () => {
  for (const e of EXPORTERS) {
    describe(e.source, () => {
      const fn = resources[e.fn];
      const policy = JSON.stringify(resources[e.policy]?.Properties ?? {});

      it('keeps its function logical ID, handler, timeout and environment source name', () => {
        expect(fn?.Type).toBe('AWS::Lambda::Function');
        expect(fn?.Properties.Handler).toBe(e.handler);
        expect(fn?.Properties.Timeout).toBe(900); // D-96: the Lambda maximum, 15 minutes
        const vars = (fn?.Properties.Environment as { Variables: Record<string, unknown> }).Variables;
        expect(vars.SOURCE_NAME).toBe(e.source);
      });

      it('has its own role, granted only its own prefixes, secret and lease key', () => {
        expect(JSON.stringify(fn?.Properties.Role)).toContain(e.fn.replace(/[0-9A-F]{8}$/, 'ServiceRole'));
        for (const prefix of e.prefixes) expect(policy).toContain(prefix);
        expect(policy).not.toContain(e.otherPrefix);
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
    expect(JSON.stringify(resources[EXPORTERS[0].policy]!.Properties)).toContain('ExactIndexTable');
    expect(JSON.stringify(resources[EXPORTERS[1].policy]!.Properties)).not.toContain('ExactIndexTable');
  });

  it('each sync machine (ExportAll, IngestAll) invokes exactly these two exporters', () => {
    const machines = Object.values(resources).filter((r) => r.Type === 'AWS::StepFunctions::StateMachine');
    expect(machines).toHaveLength(2);
    for (const machine of machines) {
      const definition = JSON.stringify(machine.Properties.DefinitionString);
      const targets = [...new Set(definition.match(/[A-Za-z]*ExportFn[0-9A-F]{8}\b/g) ?? [])].sort();
      expect(targets).toEqual(EXPORTERS.map((e) => e.fn).sort());
    }
  });
});
