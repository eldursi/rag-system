// Ticket 52 (D-63): apiProtection is CDK context on the retrieval stack. `none` leaves the API as
// ADR-0019 describes it (public: no resource policy, every method authorization NONE); an unknown
// value fails synth with the allowed list. `secret-header` (ADR-0020, D-95) creates the proxy secret
// and wires the query Lambda to read it; the API stays without a resource policy or authorizer.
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
    expect(() => synth({ apiProtection: 'iam' })).toThrow(/allowed: none, secret-header/);
  });

  it.each([{}, { apiProtection: 'none' }])('creates no proxy secret and sets no protection env with %j', (context) => {
    const t = synth(context);
    t.resourceCountIs('AWS::SecretsManager::Secret', 0);
    const vars = queryFn(t).Properties.Environment.Variables;
    expect(vars).not.toHaveProperty('API_PROTECTION');
    expect(vars).not.toHaveProperty('API_PROTECTION_SECRET_ARN');
  });
});

function queryFn(t: Template): any {
  return Object.values(t.findResources('AWS::Lambda::Function')).find(
    (fn) => (fn as any).Properties?.Environment?.Variables?.KNOWLEDGE_BASE_ID !== undefined,
  );
}

describe('apiProtection secret-header (ADR-0020, D-95)', () => {
  const t = synth({ apiProtection: 'secret-header' });
  const secrets = t.findResources('AWS::SecretsManager::Secret');
  const [secretId] = Object.keys(secrets);

  it('creates one proxy secret the operator sets', () => {
    expect(Object.keys(secrets)).toHaveLength(1);
    expect(secretId).toMatch(/ProxySecret/);
  });

  it('wires the mode and the secret ARN into the query Lambda, read through the secrets extension', () => {
    const fn = queryFn(t);
    const vars = fn.Properties.Environment.Variables;
    expect(vars.API_PROTECTION).toBe('secret-header');
    expect(vars.API_PROTECTION_SECRET_ARN).toEqual({ Ref: secretId });
    expect(JSON.stringify(fn.Properties.Layers)).toContain('AWS-Parameters-and-Secrets-Lambda-Extension');
  });

  it('grants the query Lambda read access to that secret only', () => {
    const policies = Object.values(t.findResources('AWS::IAM::Policy')) as any[];
    const reads = policies.flatMap((p) => p.Properties.PolicyDocument.Statement).filter((s: any) =>
      [s.Action].flat().includes('secretsmanager:GetSecretValue'),
    );
    expect(reads).toHaveLength(1);
    expect(reads[0].Resource).toEqual({ Ref: secretId });
  });

  it('keeps the API itself without a resource policy or authorizer', () => {
    const api = Object.values(t.findResources('AWS::ApiGateway::RestApi'))[0] as any;
    expect(api.Properties.Policy).toBeUndefined();
    for (const m of Object.values(t.findResources('AWS::ApiGateway::Method')) as any[]) {
      expect(m.Properties.AuthorizationType).toBe('NONE');
    }
  });
});
