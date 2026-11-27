// The opt-in test MCP gateway (.scratch/mcp-gateway ticket 01) and the request model on POST /query.
import { describe, expect, it } from 'vitest';
import { PRODUCTION_CONTEXT, synthRetrieval } from './support/synth.js';

const agentCore = (t: ReturnType<typeof synthRetrieval>) =>
  Object.values(t.toJSON().Resources as Record<string, { Type: string }>).filter((r) => r.Type.startsWith('AWS::BedrockAgentCore::'));

describe('POST /query request model', () => {
  const t = synthRetrieval({});
  it('requires text, allows an optional idempotencyKey, and the API has no request validator', () => {
    t.resourceCountIs('AWS::ApiGateway::RequestValidator', 0);
    const [model] = Object.values(t.findResources('AWS::ApiGateway::Model')) as any[];
    expect(model.Properties.ContentType).toBe('application/json');
    expect(model.Properties.Schema.type).toBe('object');
    expect(model.Properties.Schema.required.sort()).toEqual(['text']);
    expect(model.Properties.Schema.properties.text.type).toBe('string');
    expect(model.Properties.Schema.properties.idempotencyKey.type).toBe('string');
    const methods = Object.values(t.findResources('AWS::ApiGateway::Method')) as any[];
    const post = methods.filter((m) => m.Properties.RequestModels);
    expect(post).toHaveLength(1);
    expect(post[0].Properties.RequestModels['application/json']).toBeDefined();
    expect(post[0].Properties.RequestValidatorId).toBeUndefined();
  });
  // AgentCore refuses an export without responses (dev deploy 2026-11-27:
  // "attribute paths.'/query'(post).responses is missing").
  it('declares a 200 method response so the stage export has responses', () => {
    const methods = Object.values(t.findResources('AWS::ApiGateway::Method')) as any[];
    const [post] = methods.filter((m) => m.Properties.RequestModels);
    expect(post.Properties.MethodResponses?.map((r: any) => r.StatusCode)).toContain('200');
  });
});

describe('McpGatewayConstruct', () => {
  it('default synth has no AgentCore resource', () => {
    expect(agentCore(synthRetrieval({}))).toHaveLength(0);
  });

  it('mcpGateway=true adds 1 no-auth gateway and 1 POST /query target named ask_the_docs', () => {
    const t = synthRetrieval({ mcpGateway: 'true' });
    t.resourceCountIs('AWS::BedrockAgentCore::Gateway', 1);
    t.resourceCountIs('AWS::BedrockAgentCore::GatewayTarget', 1);
    t.hasResourceProperties('AWS::BedrockAgentCore::Gateway', { AuthorizerType: 'NONE', ProtocolType: 'MCP' });
    const [target] = Object.values(t.findResources('AWS::BedrockAgentCore::GatewayTarget')) as any[];
    const apiGw = target.Properties.TargetConfiguration.Mcp.ApiGateway;
    expect(apiGw.ApiGatewayToolConfiguration.ToolFilters).toEqual([{ FilterPath: '/query', Methods: ['POST'] }]);
    expect(apiGw.ApiGatewayToolConfiguration.ToolOverrides).toHaveLength(1);
    expect(apiGw.ApiGatewayToolConfiguration.ToolOverrides[0]).toMatchObject({ Name: 'ask_the_docs', Path: '/query', Method: 'POST' });
    expect(apiGw.Stage).toBe('prod');
    expect(Object.values(t.toJSON().Outputs as Record<string, any>).some((o) => JSON.stringify(o.Value).includes('GatewayUrl'))).toBe(true);
  });

  it('the target waits for the API stage', () => {
    const t = synthRetrieval({ mcpGateway: 'true' });
    const [target] = Object.values(t.findResources('AWS::BedrockAgentCore::GatewayTarget')) as any[];
    const stageIds = Object.keys(t.findResources('AWS::ApiGateway::Stage'));
    expect(stageIds.some((id) => (target.DependsOn ?? []).includes(id))).toBe(true);
  });

  it('mcpGateway=true in a production build throws', () => {
    expect(() => synthRetrieval({ ...PRODUCTION_CONTEXT, mcpGateway: 'true' }, true)).toThrow(/mcpGateway/);
  });
});
