// D-169 migration of an existing EDGE API (dev 0qzntenr1c). API Gateway refused the endpoint type
// and the enhanced security policy in 1 update ("Unable to update the endpoint type. Update security
// policy with endpoint access mode first", dev deploy 2026-11-26). Context `queryApiMigration=regional-first`
// is the first of 2 deploys: it changes only the endpoint type, with the legacy policy and no access
// mode. The next deploy, without the flag, adds the enhanced policy and BASIC. A new API (production)
// needs no flag: the default template is the D-169 end state, pinned in tests/fitness/query-api.fitness.test.ts.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../infra/retrieval-stack.js';

function synth(context: Record<string, unknown> = {}): Template {
  const app = new App({ context });
  return Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
}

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

  it('the default is the end state, so a new API is created with it in 1 deploy', () => {
    const props = restApiProps(synth());
    expect(props.EndpointConfiguration).toEqual({ Types: ['REGIONAL'] });
    expect(props.SecurityPolicy).toBe('SecurityPolicy_TLS13_1_2_2021_06');
    expect(props.EndpointAccessMode).toBe('BASIC');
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
