// Ticket 20 / D-51: the built-in query console (GET / served by QueryApi/UiFn) is a dev tool. The
// production template (`--context env=prod`) has no GET method and no UiFn; the dev template has both.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildApp } from '../infra/app.js';

function templates(context: Record<string, unknown>): Template[] {
  return buildApp({ ...context, legacyStack: 'true' }) // RagStack is opt-in (D-105)
    .node.children.filter((c): c is Stack => Stack.isStack(c))
    .filter((s) => s.stackName === 'RagStack' || s.stackName === 'RagRetrievalStack')
    .map((s) => Template.fromStack(s));
}

const getMethods = (t: Template) => Object.keys(t.findResources('AWS::ApiGateway::Method', { Properties: { HttpMethod: 'GET' } }));
const uiFns = (t: Template) =>
  Object.keys(t.findResources('AWS::Lambda::Function')).filter((id) => id.startsWith('QueryApiUiFn'));

afterEach(() => vi.unstubAllEnvs());

describe('the GET / query console is dev-only (ticket 20, D-51)', () => {
  it('the production template has no GET method and no UiFn', () => {
    vi.stubEnv('GITLAB_CI', 'true'); // production context is CI-only (production-deploy-guard.ts)
    const prod = templates({ env: 'prod' });
    expect(prod).toHaveLength(2);
    for (const t of prod) {
      expect(getMethods(t)).toEqual([]);
      expect(uiFns(t)).toEqual([]);
    }
  });

  it('the dev template has the GET method and the UiFn', () => {
    const dev = templates({ env: 'dev' });
    expect(dev).toHaveLength(2);
    for (const t of dev) {
      expect(getMethods(t)).toHaveLength(1);
      expect(uiFns(t)).toHaveLength(1);
    }
  });
});
