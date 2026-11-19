// D-129: the dev deploy turns on the checked-in custom generation prompt (infra/prompts/generation-prompt.txt);
// production stays on Bedrock's default until the dev citation check passes (docs/RUNBOOK.md).
import { describe, it, expect, afterEach, vi } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildApp } from '../infra/app.js';

function queryLambdaEnv(context: Record<string, unknown>): Record<string, unknown> {
  const stack = buildApp(context).node.children.find(
    (c): c is Stack => Stack.isStack(c) && c.stackName === 'RagRetrievalStack',
  );
  const fns = Object.values(Template.fromStack(stack!).findResources('AWS::Lambda::Function')).filter(
    (fn) => (fn as any).Properties?.Environment?.Variables?.KNOWLEDGE_BASE_ID !== undefined,
  );
  expect(fns, 'exactly one query Lambda').toHaveLength(1);
  return (fns[0] as any).Properties.Environment.Variables as Record<string, unknown>;
}

// Lambda allows 4 KB for all keys and values together. A string counts by its length; a CloudFormation
// intrinsic resolves at deploy time, so it is counted as 100 bytes (a table name or an ARN is shorter).
function envBytes(env: Record<string, unknown>): number {
  return Object.entries(env).reduce(
    (sum, [key, value]) => sum + Buffer.byteLength(key) + (typeof value === 'string' ? Buffer.byteLength(value) : 100),
    0,
  );
}

afterEach(() => vi.unstubAllEnvs());

describe('the custom generation prompt is on in dev and off in production (D-129)', () => {
  it('dev gets the checked-in prompt with both required placeholders, inside the 4 KB env budget', () => {
    const env = queryLambdaEnv({ env: 'dev' });
    const prompt = env.GENERATION_PROMPT_TEMPLATE as string;
    expect(prompt).toContain('$search_results$');
    expect(prompt).toContain('$output_format_instructions$');
    expect(envBytes(env)).toBeLessThan(4096);
  });

  it("dev turns it off with --context generationPromptTemplate=off", () => {
    expect(queryLambdaEnv({ env: 'dev', generationPromptTemplate: 'off' }).GENERATION_PROMPT_TEMPLATE).toBe('off');
  });

  it("production keeps Bedrock's default: the reviewed config states 'off'", () => {
    vi.stubEnv('GITLAB_CI', 'true'); // production context is CI-only (production-deploy-guard.ts)
    expect(queryLambdaEnv({ env: 'prod', generationPromptTemplate: 'off' }).GENERATION_PROMPT_TEMPLATE).toBe('off');
  });

  it('production sets no prompt even when the context is missing', () => {
    vi.stubEnv('GITLAB_CI', 'true');
    expect(queryLambdaEnv({ env: 'prod' })).not.toHaveProperty('GENERATION_PROMPT_TEMPLATE');
  });
});
