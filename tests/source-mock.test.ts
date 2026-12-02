// SourceMock (infra/constructs/source-mock-construct.ts, infra/lambdas/source-mock): fake GitLab and
// Confluence APIs for a dev sync test. The paths below are the ones the Python clients build
// (ingestion/gitlab_export/gitlab_client.py, ingestion/confluence_export/confluence_client.py).
import { describe, it, expect } from 'vitest';
import { handler } from '../infra/lambdas/source-mock/index.js';
import { synthIngestion } from './support/synth.js';

const call = async (rawPath: string, query: Record<string, string> = {}) => {
  const res = await handler({ rawPath, queryStringParameters: query, requestContext: { domainName: 'mock.example' } });
  return { status: res.statusCode, body: JSON.parse(res.body) as Record<string, unknown> & unknown[] };
};
const SHA = '0123456789abcdef0123456789abcdef01234567';
const PROJECT = '/gitlab/api/v4/projects/meridian%2Fhandbook';

describe('SourceMock GitLab', () => {
  it('answers head, tree and file reads for meridian/handbook', async () => {
    expect((await call(PROJECT)).body).toMatchObject({ default_branch: 'main' });
    expect((await call(`${PROJECT}/repository/branches/main`)).body).toEqual({ commit: { id: SHA } });
    const tree = (await call(`${PROJECT}/repository/tree`, { recursive: 'true', ref: SHA })).body;
    expect((tree as unknown as { path: string }[]).map((f) => f.path)).toEqual(['README.md', 'docs/onboarding.md']);
    const file = await call(`${PROJECT}/repository/files/docs%2Fonboarding.md`, { ref: SHA });
    expect(Buffer.from(String(file.body.content), 'base64').toString()).toContain('# Onboarding');
  });

  it('returns 404 for another project and for compare, so the exporter walks the tree', async () => {
    expect((await call('/gitlab/api/v4/projects/other%2Frepo')).status).toBe(404);
    expect((await call(`${PROJECT}/repository/compare`, { from: 'x', to: SHA })).status).toBe(404);
  });
});

describe('SourceMock Confluence', () => {
  it('answers the space, page listing, labels and page reads for ENG', async () => {
    expect((await call('/confluence/wiki/api/v2/spaces', { keys: 'ENG' })).body).toEqual({ results: [{ id: '100', key: 'ENG' }] });
    const pages = (await call('/confluence/wiki/api/v2/spaces/100/pages', { status: 'current', limit: '250' })).body;
    expect((pages.results as { id: string }[]).map((p) => p.id)).toEqual(['1001', '1002']);
    expect((await call('/confluence/wiki/api/v2/spaces/100/content/labels')).body).toEqual({ results: [] });
    const page = (await call('/confluence/wiki/api/v2/pages/1001', { 'body-format': 'export_view' })).body;
    expect(page).toMatchObject({ body: { export_view: { value: expect.stringContaining('Engineering overview') } } });
  });
});

describe('SourceMock wiring', () => {
  const exporterEnv = (context: Record<string, string>) => {
    const fns = Object.values(synthIngestion(context).findResources('AWS::Lambda::Function')) as { Properties: { Environment?: { Variables?: Record<string, unknown> } } }[];
    return fns.map((f) => f.Properties.Environment?.Variables ?? {}).filter((v) => 'SOURCE_NAME' in v);
  };

  it('points both exporters at the mock only with the flag', () => {
    const off = exporterEnv({ gitlabProjects: 'meridian/handbook', confluenceSpaces: 'ENG' });
    expect(off.map((v) => v.GITLAB_BASE_URL ?? v.CONFLUENCE_BASE_URL)).toEqual(['https://gitlab.com', 'https://example.atlassian.net']);
    const on = exporterEnv({ gitlabProjects: 'meridian/handbook', confluenceSpaces: 'ENG', sourceMock: 'true' });
    expect(JSON.stringify(on)).toContain('/gitlab');
    expect(JSON.stringify(on)).toContain('/confluence');
    expect(JSON.stringify(on)).not.toContain('https://gitlab.com');
  });

  it('refuses the flag in a production build', () => {
    expect(() => synthIngestion({ gitlabProjects: 'meridian/handbook', sourceMock: 'true' }, true)).toThrow(/dev only/);
  });
});
