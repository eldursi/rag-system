// Each cleanup function holds only its source's lock and storage permissions.
import { describe, expect, it } from 'vitest';
import { synthIngestion } from './support/synth.js';

type Resource = { Type: string; Properties: Record<string, unknown> };
const resources = (synthIngestion({ gitlabProjects: 'group/project', confluenceSpaces: 'ENG' }).toJSON() as
  { Resources: Record<string, Resource> }).Resources;

describe('removed-scope cleanup functions', () => {
  for (const source of ['gitlab', 'confluence'] as const) {
    it(`${source} has only the permissions needed for its own cleanup`, () => {
      // The cleanup function is the Node.js function with a source name and no request rate (the importer has one).
      const fn = Object.values(resources).find((r) => r.Type === 'AWS::Lambda::Function'
        && r.Properties.Runtime === 'nodejs24.x'
        && (r.Properties.Environment as { Variables?: Record<string, unknown> })?.Variables?.SOURCE_NAME === source
        && (r.Properties.Environment as { Variables?: Record<string, unknown> })?.Variables?.REQUESTS_PER_MINUTE === undefined);
      expect(fn).toBeDefined();
      expect(fn!.Properties.Timeout).toBe(900);
      const role = (fn!.Properties.Role as { 'Fn::GetAtt': [string, string] })['Fn::GetAtt'][0];
      const policy = JSON.stringify(Object.values(resources).filter((r) => r.Type === 'AWS::IAM::Policy'
        && JSON.stringify(r.Properties.Roles).includes(role)));
      expect(policy).toContain(`/${source}/*`);
      expect(policy).toContain(`ingestion-state/${source}/scopes/*`);
      expect(policy).toContain(`ingestion-state/${source}/listings/*`);
      expect(policy).toContain(`lock#${source}`);
      expect(policy).not.toContain(`lock#${source === 'gitlab' ? 'confluence' : 'gitlab'}`);
      expect(policy).not.toContain(`/${source === 'gitlab' ? 'confluence' : 'gitlab'}/*`);
      expect(policy).not.toContain('secretsmanager:');
      expect(policy).not.toContain('bedrock:');
      expect(policy).not.toContain('dynamodb:PutItem');
      expect(policy).not.toContain('dynamodb:Query');
      // No exact-index rows remain to delete (D-268): cleanup only reads the source lock.
      expect(policy).not.toContain('dynamodb:DeleteItem');
    });
  }
});
