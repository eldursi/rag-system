// D-129 (amended 2026-11-19): the custom generation prompt is the file infra/prompts/generation-prompt.txt,
// bundled into the query Lambda package. No environment variable carries it and there is no on/off switch:
// dev and production ship the same file (owner decision, 2026-11-19).
import { describe, it, expect, afterAll, afterEach, vi } from 'vitest';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildApp } from '../infra/app.js';

const outdirs: string[] = [];
afterAll(() => {
  for (const dir of outdirs) rmSync(dir, { recursive: true, force: true });
});
afterEach(() => vi.unstubAllEnvs());

function queryLambda(context: Record<string, unknown>) {
  const app = buildApp(context);
  const outdir = app.outdir;
  outdirs.push(outdir);
  const stack = app.node.children.find((c): c is Stack => Stack.isStack(c) && c.stackName === 'RagRetrievalStack');
  const fns = Object.values(Template.fromStack(stack!).findResources('AWS::Lambda::Function')).filter(
    (fn) => (fn as any).Properties?.Environment?.Variables?.KNOWLEDGE_BASE_ID !== undefined,
  );
  expect(fns, 'exactly one query Lambda').toHaveLength(1);
  const props = (fns[0] as any).Properties;
  const hash = String(props.Code.S3Key).replace(/\.zip$/, '');
  const path = join(outdir, `asset.${hash}`, 'generation-prompt.txt');
  return { env: props.Environment.Variables as Record<string, unknown>, bundledPrompt: existsSync(path) ? readFileSync(path, 'utf8') : undefined };
}

const SOURCE = readFileSync(join(import.meta.dirname, '..', 'infra', 'prompts', 'generation-prompt.txt'), 'utf8');

describe('the generation prompt is a bundled file, the same in dev and production (D-129)', () => {
  it.each([
    ['dev', { env: 'dev' }],
    ['production', { env: 'prod' }],
    ['no env context', {}],
  ])('%s bundles the checked-in prompt, unchanged, with both placeholders', (_name, context) => {
    vi.stubEnv('GITLAB_CI', 'true'); // production context is CI-only (production-deploy-guard.ts)
    const { bundledPrompt } = queryLambda(context);
    expect(bundledPrompt).toBe(SOURCE);
    expect(bundledPrompt).toContain('$search_results$');
    expect(bundledPrompt).toContain('$output_format_instructions$');
  });

  it('no environment variable carries the prompt', () => {
    expect(queryLambda({ env: 'dev' }).env).not.toHaveProperty('GENERATION_PROMPT_TEMPLATE');
  });
});
