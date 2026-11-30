// Migrating an existing EDGE API (D-169): API Gateway refuses the endpoint type and the enhanced
// security policy in 1 update. `queryApiMigration=regional-first` is the first of 2 deploys (endpoint
// type only); the next deploy, without the flag, adds the policy and BASIC. The default end state is
// pinned in architecture/query-api.
import { describe, it, expect } from 'vitest';
import { type Template } from 'aws-cdk-lib/assertions';
import { synthRetrieval } from './support/synth.js';

const synth = (context: Record<string, unknown> = {}): Template => synthRetrieval(context);

function restApiProps(template: Template): Record<string, unknown> {
  const apis = Object.values(template.findResources('AWS::ApiGateway::RestApi'));
  expect(apis).toHaveLength(1);
  return apis[0].Properties as Record<string, unknown>;
}

function deploymentIds(template: Template): string[] {
  return Object.keys(template.findResources('AWS::ApiGateway::Deployment'));
}

describe('query API transport migration (D-169)', () => {
  it('regional-first changes only the endpoint type: REGIONAL, no security policy, no access mode', () => {
    const props = restApiProps(synth({ queryApiMigration: 'regional-first' }));
    expect(props.EndpointConfiguration).toEqual({ Types: ['REGIONAL'] });
    expect(props).not.toHaveProperty('SecurityPolicy');
    expect(props).not.toHaveProperty('EndpointAccessMode');
  });

  it('the second deploy gives the stage a new deployment (the logical id changes)', () => {
    const first = deploymentIds(synth({ queryApiMigration: 'regional-first' }));
    const second = deploymentIds(synth());
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);
    expect(first[0]).not.toBe(second[0]);
  });

  it('refuses an unknown value at synth', () => {
    expect(() => synth({ queryApiMigration: 'policy-first' })).toThrow(/queryApiMigration must be "regional-first" or unset/);
  });
});
