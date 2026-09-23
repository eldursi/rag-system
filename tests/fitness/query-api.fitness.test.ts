// Fitness test file: protects the MVP /query edge shape (ADR-0009) so the REST API
// resource-policy IP allowlist and query Lambda config cannot drift silently.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { RagStack } from '../../infra/app.js';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';

function synth(context: Record<string, unknown> = {}): Template {
  const app = new App({ context });
  const stack = new RagStack(app, 'TestStack', { env: { region: 'eu-west-1' } });
  return Template.fromStack(stack);
}

describe('fitness: /query REST API edge (ADR-0009)', () => {
  // Verifies the query endpoint is an API Gateway REST API, not an HTTP API/WAF substitute.
  it('synthesizes a REST API for /query', () => {
    const template = synth();
    template.resourceCountIs('AWS::ApiGateway::RestApi', 1);
    template.hasResourceProperties('AWS::ApiGateway::Method', {
      HttpMethod: 'POST',
      AuthorizationType: 'NONE',
    });
  });

  // Verifies the query console is served from the SAME REST API (GET /), so it sits behind the
  // resource-policy IP allowlist (ADR-0009), and that its Lambda has no corpus/data access - it
  // only renders a static page (it carries ENGINE_LABEL but never KNOWLEDGE_BASE_ID/COST_TABLE).
  it('serves the console on GET / from a data-free UI Lambda', () => {
    const template = synth();
    template.hasResourceProperties('AWS::ApiGateway::Method', {
      HttpMethod: 'GET',
      AuthorizationType: 'NONE',
    });
    const uiFns = template.findResources('AWS::Lambda::Function', {
      Properties: { Environment: { Variables: Match.objectLike({ ENGINE_LABEL: Match.anyValue() }) } },
    });
    const ids = Object.keys(uiFns);
    expect(ids).toHaveLength(1);
    const vars = (uiFns[ids[0]].Properties as { Environment: { Variables: Record<string, unknown> } })
      .Environment.Variables;
    expect(vars).not.toHaveProperty('KNOWLEDGE_BASE_ID');
    expect(vars).not.toHaveProperty('COST_TABLE_NAME');
  });

  // Verifies the stack is closed by default until real office/VPN CIDRs are passed via context.
  it('defaults the resource policy to the closed-by-default placeholder CIDR', () => {
    const template = synth();
    template.hasResourceProperties('AWS::ApiGateway::RestApi', {
      Policy: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Condition: { NotIpAddress: { 'aws:SourceIp': ['203.0.113.0/24'] } },
          }),
        ]),
      },
    });
  });

  // Verifies deploy-time knobs flow into the synthesized API/Lambda shape.
  it('honors allowedCidrs, allowedOrigins and dailyCap CDK context overrides', () => {
    const template = synth({
      allowedCidrs: '198.51.100.10/32,198.51.100.11/32',
      allowedOrigins: 'https://backstage.example.test',
      dailyCap: '5',
    });
    template.hasResourceProperties('AWS::ApiGateway::RestApi', {
      Policy: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Condition: { NotIpAddress: { 'aws:SourceIp': ['198.51.100.10/32', '198.51.100.11/32'] } },
          }),
        ]),
      },
    });
    template.hasResourceProperties('AWS::Lambda::Function', {
      Environment: { Variables: Match.objectLike({ DAILY_CAP: '5', TRUSTED_ORIGINS: 'https://backstage.example.test' }) },
    });
  });

  it('rejects wildcard or path-bearing browser origins before synthesis', () => {
    const wildcard = new App({ context: { allowedOrigins: 'https://*.example.test' } });
    expect(() => new RagStack(wildcard, 'WildcardOriginStack', { env: { region: 'eu-west-1' } })).toThrow(/allowedOrigins/);
    const path = new App({ context: { allowedOrigins: 'https://backstage.example.test/rag' } });
    expect(() => new RagStack(path, 'PathOriginStack', { env: { region: 'eu-west-1' } })).toThrow(/allowedOrigins/);
  });

  // Bad context should fail at synth time, not produce a Lambda with a nonsensical cap.
  it('rejects an invalid dailyCap context value', () => {
    const app = new App({ context: { dailyCap: 'abc' } });
    expect(() => new RagStack(app, 'BadStack', { env: { region: 'eu-west-1' } })).toThrow(/dailyCap/);
  });

  // The IP allowlist is the MVP access control. Invalid ranges and global /0 ranges must fail
  // before synth, or `/query` can become effectively public with AuthorizationType.NONE.
  it('rejects invalid or global allowedCidrs context values', () => {
    const invalid = new App({ context: { allowedCidrs: 'not-a-cidr' } });
    expect(() => new RagStack(invalid, 'InvalidCidrStack', { env: { region: 'eu-west-1' } })).toThrow(/allowedCidrs/);

    const publicIpv4 = new App({ context: { allowedCidrs: '0.0.0.0/0' } });
    expect(() => new RagStack(publicIpv4, 'PublicIpv4Stack', { env: { region: 'eu-west-1' } })).toThrow(/global/);

    const publicIpv6 = new App({ context: { allowedCidrs: '::/0' } });
    expect(() => new RagStack(publicIpv6, 'PublicIpv6Stack', { env: { region: 'eu-west-1' } })).toThrow(/global/);
  });

  // Future env-specific stacks may pass props instead of CDK context; props must not bypass
  // validation.
  it('validates direct dailyCap and allowedCidrs props too', () => {
    const app = new App();
    expect(
      () =>
        new RagStack(app, 'BadPropsStack', {
          env: { region: 'eu-west-1' },
          dailyCap: 0,
          allowedCidrs: ['198.51.100.10/32'],
        }),
    ).toThrow(/dailyCap/);

    expect(
      () =>
        new RagStack(app, 'PublicPropsStack', {
          env: { region: 'eu-west-1' },
          dailyCap: 5,
          allowedCidrs: ['0.0.0.0/0'],
        }),
    ).toThrow(/global/);
  });
  // The engine choice must be stated, never inferred. It used to default to 'managed-kb' in the
  // application, which fails OPEN: that adapter sends no retrievalConfiguration, so the
  // `deprecated != true` filter silently stops applying (ADR-0010 corpus governance) and the
  // answerability judge is skipped. A dropped variable would have downgraded retrieval and
  // weakened refusal with no error and no alarm.
  it('every query Lambda states its retrieval engine explicitly', () => {
    const app = new App();
    const ingestion = buildIngestionStack(app, false);
    const template = Template.fromStack(buildRetrievalStack(app, ingestion, false));

    const query = Object.values(template.findResources('AWS::Lambda::Function')).find(
      (fn) => (fn as any).Properties?.Environment?.Variables?.KNOWLEDGE_BASE_ID !== undefined,
    ) as any;
    expect(query, 'RagRetrievalStack query function').toBeDefined();
    expect(query.Properties.Environment.Variables.RETRIEVAL_BACKEND).toBe('s3-vectors');
    // And it must give up before API Gateway's integration timeout, so the application returns
    // its own typed error with a traceId and an audit record rather than an uncorrelatable 504.
    expect(query.Properties.Timeout).toBeLessThan(29);
    expect(query.Properties.MemorySize).toBeGreaterThan(128);
  });
});
