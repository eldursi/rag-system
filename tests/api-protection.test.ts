// Ticket 52 (D-63): apiProtection is CDK context on the retrieval stack. `none` leaves the API as
// ADR-0019 describes it (public: no resource policy, every method authorization NONE); an unknown
// value fails synth with the allowed list.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../infra/retrieval-stack.js';

function synth(context: Record<string, unknown>): Template {
  const app = new App({ context });
  return Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
}

describe('apiProtection context on the retrieval stack', () => {
  it.each([{}, { apiProtection: 'none' }])('synthesizes the open API with %j', (context) => {
    const t = synth(context);
    const api = Object.values(t.findResources('AWS::ApiGateway::RestApi'))[0] as any;
    expect(api.Properties.Policy).toBeUndefined();
    const methods = Object.values(t.findResources('AWS::ApiGateway::Method')) as any[];
    expect(methods.length).toBeGreaterThan(0);
    for (const m of methods) expect(m.Properties.AuthorizationType).toBe('NONE');
  });

  it('fails synth on an unknown mode and names the allowed modes', () => {
    expect(() => synth({ apiProtection: 'iam' })).toThrow(/allowed: none/);
  });
});
