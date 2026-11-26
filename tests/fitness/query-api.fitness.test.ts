// Fitness test file: protects the /query edge shape (ADR-0019; ADR-0020 adds
// the API protection modes) so the REST API and the query Lambda config cannot drift silently.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';
import { API_PROTECTION_MODES } from '../../infra/api-protection.js';

// RagRetrievalStack is the only stack with a /query API since the legacy RagStack was deleted (D-109).
function retrievalStack(app: App) {
  return buildRetrievalStack(app, buildIngestionStack(app, false), false);
}

function synth(context: Record<string, unknown> = {}): Template {
  return Template.fromStack(retrievalStack(new App({ context })));
}

describe('fitness: /query REST API edge (ADR-0019)', () => {
  // Verifies the query endpoint is an API Gateway REST API, not an HTTP API/WAF substitute.
  it('synthesizes a REST API for /query', () => {
    const template = synth();
    template.resourceCountIs('AWS::ApiGateway::RestApi', 1);
    template.hasResourceProperties('AWS::ApiGateway::Method', {
      HttpMethod: 'POST',
      AuthorizationType: 'NONE',
    });
  });

  // Verifies the query console is served from the SAME REST API (GET /), so it shares the
  // API's one URL (ADR-0019), and that its Lambda has no corpus/data access - it
  // only renders a static page (no environment, so never KNOWLEDGE_BASE_ID/COST_TABLE).
  it('serves the console on GET / from a data-free UI Lambda', () => {
    const template = synth();
    template.hasResourceProperties('AWS::ApiGateway::Method', {
      HttpMethod: 'GET',
      AuthorizationType: 'NONE',
    });
    const uiFns = template.findResources('AWS::Lambda::Function', { Properties: { Handler: 'handler.handler' } });
    const ids = Object.keys(uiFns);
    expect(ids).toHaveLength(1);
    expect(uiFns[ids[0]].Properties).not.toHaveProperty('Environment');
  });

  // ADR-0019: the API is public by owner decision. This pins that decision: no resource policy,
  // no IP condition, so a restored allowlist (or a half-removed one) fails here and must come with
  // a new ADR. ADR-0020's modes keep this: `secret-header` is checked in the Lambda, not in a policy.
  it('synthesizes the REST API with no resource policy', () => {
    const apis = Object.values(synth().findResources('AWS::ApiGateway::RestApi')) as any[];
    expect(apis).toHaveLength(1);
    expect(apis[0].Properties).not.toHaveProperty('Policy');
  });

  // ADR-0020 (D-95): API protection has exactly two modes. `none` (the default) deploys no proxy
  // secret and no protection env, so the API stays as ADR-0019 describes it. `secret-header`
  // deploys one secret, tells the query Lambda to require it, and grants the read. A third mode,
  // or a secret-header mode that forgot the env or the grant, fails here and needs a new ADR.
  it('has exactly the none and secret-header API protection modes (ADR-0020)', () => {
    expect(API_PROTECTION_MODES).toEqual(['none', 'secret-header']);
    const retrieval = (context: Record<string, unknown>) => {
      const app = new App({ context });
      return Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
    };
    const queryVars = (t: Template) => (Object.values(t.findResources('AWS::Lambda::Function')).find(
      (fn) => (fn as any).Properties?.Environment?.Variables?.KNOWLEDGE_BASE_ID !== undefined,
    ) as any).Properties.Environment.Variables;

    const open = retrieval({});
    open.resourceCountIs('AWS::SecretsManager::Secret', 0);
    expect(queryVars(open)).not.toHaveProperty('API_PROTECTION');

    const guarded = retrieval({ apiProtection: 'secret-header' });
    const [secretId, ...more] = Object.keys(guarded.findResources('AWS::SecretsManager::Secret'));
    expect(more).toEqual([]);
    expect(queryVars(guarded)).toMatchObject({ API_PROTECTION: 'secret-header', API_PROTECTION_SECRET_ARN: { Ref: secretId } });
    guarded.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: { Statement: Match.arrayWith([Match.objectLike({ Resource: { Ref: secretId } })]) },
    });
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
    const wildcard = new App({ context: { allowedOrigins: 'https://*.example.test' } });
    expect(() => retrievalStack(wildcard)).toThrow(/allowedOrigins/);
    const path = new App({ context: { allowedOrigins: 'https://backstage.example.test/rag' } });
    expect(() => retrievalStack(path)).toThrow(/allowedOrigins/);
  });

  // Bad context should fail at synth time, not produce a Lambda with a nonsensical cap.
  it('rejects an invalid dailyCap context value', () => {
    const app = new App({ context: { dailyCap: 'abc' } });
    expect(() => retrievalStack(app)).toThrow(/dailyCap/);
  });

  // The IP allowlist is gone (ADR-0019). `allowedCidrs` must not survive anywhere live: a context
  // key nobody reads would let an operator believe the API is still gated. ADR history is exempt.
  it('keeps no allowedCidrs or aws:SourceIp gate in code, scripts or deployment config', () => {
    const roots = ['infra', 'src', 'scripts', 'deployment'];
    const hits: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === 'cdk.out') continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) { walk(path); continue; }
        if (!/\.(ts|mjs|js|json|sh|html)$/.test(name)) continue;
        if (/allowedCidrs|ALLOWED_CIDRS|NotIpAddress|aws:SourceIp/.test(readFileSync(path, 'utf8'))) hits.push(path);
      }
    };
    roots.forEach(walk);
    expect(hits).toEqual([]);
  });

  // The query Lambda must give up before API Gateway's integration timeout (D-33).
  it('the query Lambda times out before API Gateway', () => {
    const app = new App();
    const ingestion = buildIngestionStack(app, false);
    const template = Template.fromStack(buildRetrievalStack(app, ingestion, false));

    const query = Object.values(template.findResources('AWS::Lambda::Function')).find(
      (fn) => (fn as any).Properties?.Environment?.Variables?.KNOWLEDGE_BASE_ID !== undefined,
    ) as any;
    expect(query, 'RagRetrievalStack query function').toBeDefined();
    // It must give up before API Gateway's integration timeout, so the application returns
    // its own typed error with a traceId and an audit record rather than an uncorrelatable 504.
    expect(query.Properties.Timeout).toBeLessThan(29);
    expect(query.Properties.MemorySize).toBeGreaterThan(128);
  });
});

// Ticket 64 (D-169): the default execute-api endpoint is REGIONAL and accepts TLS 1.2 or newer only.
// The legacy TLS_1_2 policy cannot replace TLS_1_0 on an existing API (AWS docs), so the API uses
// the enhanced SecurityPolicy_TLS13_1_2_2021_06 (same TLS 1.2 and 1.3 ciphers), which requires an
// endpoint access mode: BASIC (owner, 2026-11-26).
describe('fitness: /query REST API transport (ticket 64, D-169)', () => {
  it('uses a REGIONAL endpoint, the enhanced TLS 1.2 policy and BASIC access mode', () => {
    const template = synth();
    template.hasResourceProperties('AWS::ApiGateway::RestApi', {
      EndpointConfiguration: { Types: ['REGIONAL'] },
      SecurityPolicy: 'SecurityPolicy_TLS13_1_2_2021_06',
      EndpointAccessMode: 'BASIC',
    });
  });
});
