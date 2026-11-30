// Architecture test (ADR-0019, ADR-0020, D-169): the /query edge shape, so the REST API and the query Lambda
// config cannot drift silently.
import { describe, it, expect } from 'vitest';
import { Match } from 'aws-cdk-lib/assertions';
import { API_PROTECTION_MODES } from '../../infra/api-protection.js';
import { queryLambda, synthRetrieval as synth } from '../support/synth.js';

describe('architecture: /query REST API edge (ADR-0019)', () => {
  // Verifies the query endpoint is an API Gateway REST API, not an HTTP API/WAF substitute.
  it('synthesizes a REST API for /query', () => {
    const template = synth();
    template.resourceCountIs('AWS::ApiGateway::RestApi', 1);
    template.hasResourceProperties('AWS::ApiGateway::Method', {
      HttpMethod: 'POST',
      AuthorizationType: 'NONE',
    });
  });

  // The chat UIs live in frontend/; the API has only POST methods (and OPTIONS when origins are set).
  it('serves no GET method: there is no console on the API', () => {
    const methods = Object.values(synth().findResources('AWS::ApiGateway::Method')) as any[];
    expect(methods.length).toBeGreaterThan(0);
    expect(methods.map((m) => m.Properties.HttpMethod)).not.toContain('GET');
  });

  // ADR-0019: the API is public by owner decision. This pins that decision: no resource policy,
  // no IP condition, so a restored allowlist (or a half-removed one) fails here and must come with
  // a new ADR. ADR-0020's modes keep this: `secret-header` is checked in the Lambda, not in a policy.
  it('synthesizes the REST API with no resource policy', () => {
    const apis = Object.values(synth().findResources('AWS::ApiGateway::RestApi')) as any[];
    expect(apis).toHaveLength(1);
    expect(apis[0].Properties).not.toHaveProperty('Policy');
  });

  // A third mode needs a new ADR. What each mode synthesizes is pinned in api-protection.test.ts.
  it('has exactly the none and secret-header API protection modes (ADR-0020)', () => {
    expect(API_PROTECTION_MODES).toEqual(['none', 'secret-header']);
  });

  // Verifies deploy-time knobs flow into the synthesized API/Lambda shape.
  it('honors allowedOrigins and dailyCap CDK context overrides', () => {
    const template = synth({
      allowedOrigins: 'https://backstage.example.test',
      dailyCap: '5',
    });
    template.hasResourceProperties('AWS::Lambda::Function', {
      Environment: { Variables: Match.objectLike({ DAILY_CAP: '5', TRUSTED_ORIGINS: 'https://backstage.example.test' }) },
    });
  });

  it('rejects wildcard or path-bearing browser origins before synthesis', () => {
    expect(() => synth({ allowedOrigins: 'https://*.example.test' })).toThrow(/allowedOrigins/);
    expect(() => synth({ allowedOrigins: 'https://backstage.example.test/rag' })).toThrow(/allowedOrigins/);
  });

  // Bad context should fail at synth time, not produce a Lambda with a nonsensical cap.
  it('rejects an invalid dailyCap context value', () => {
    expect(() => synth({ dailyCap: 'abc' })).toThrow(/dailyCap/);
  });

  // The query Lambda must give up before API Gateway's integration timeout (D-33).
  it('the query Lambda times out before API Gateway', () => {
    // Then the application returns its own typed error with a traceId, not an uncorrelated 504.
    const query = queryLambda(synth()) as unknown as { Properties: { Timeout: number; MemorySize: number } };
    expect(query.Properties.Timeout).toBeLessThan(29);
    expect(query.Properties.MemorySize).toBeGreaterThan(128);
  });
});

// D-169: the default endpoint is REGIONAL and accepts TLS 1.2 or 1.3 only. The enhanced policy needs
// an endpoint access mode (BASIC). The 2-deploy migration of an existing API: query-api-transport-migration.test.ts.
describe('architecture: /query REST API transport (D-169)', () => {
  it('uses a REGIONAL endpoint, the enhanced TLS 1.2 policy and BASIC access mode', () => {
    const template = synth();
    template.hasResourceProperties('AWS::ApiGateway::RestApi', {
      EndpointConfiguration: { Types: ['REGIONAL'] },
      SecurityPolicy: 'SecurityPolicy_TLS13_1_2_2021_06',
      EndpointAccessMode: 'BASIC',
    });
  });
});
