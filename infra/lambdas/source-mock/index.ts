// Fake GitLab and Confluence REST APIs for a dev sync test (context `sourceMock=true`, dev only).
// Fixed, read-only data: GitLab project `meridian/handbook` and Confluence space `ENG`.
// It answers only the calls the exporters make (ingestion/gitlab_export/gitlab_client.py,
// ingestion/confluence_export/confluence_client.py). It ignores credentials.

interface HttpEvent {
  rawPath: string;
  queryStringParameters?: Record<string, string>;
  requestContext: { domainName: string };
}
interface HttpResult { statusCode: number; headers: Record<string, string>; body: string }

const PROJECT = 'meridian/handbook';
const SHA = '0123456789abcdef0123456789abcdef01234567';
const GITLAB_FILES: Record<string, string> = {
  'README.md': '# Meridian handbook\n\nThis mock handbook explains how the Meridian team works.\n\nThe team ships every Tuesday.\n',
  'docs/onboarding.md': '# Onboarding\n\nNew starters get a laptop on day 1 and a buddy for the first 2 weeks.\n',
};
const SPACE = { key: 'ENG', id: '100' };
const PAGES = [
  { id: '1001', title: 'Engineering overview', html: '<h1>Engineering overview</h1><p>The engineering group has 4 teams.</p>' },
  { id: '1002', title: 'On-call rota', html: '<h1>On-call rota</h1><p>Each team is on call for 1 week at a time.</p>' },
];

const json = (body: unknown, statusCode = 200): HttpResult =>
  ({ statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const notFound = (): HttpResult => json({ message: '404 Not Found' }, 404);

function gitlab(rest: string, q: Record<string, string>, origin: string): HttpResult {
  const prefix = `/api/v4/projects/${PROJECT}`;
  if (!rest.startsWith(prefix)) return notFound();
  const tail = rest.slice(prefix.length);
  if (tail === '') return json({ default_branch: 'main', web_url: `${origin}/gitlab/${PROJECT}` });
  if (tail === '/repository/branches/main') return json({ commit: { id: SHA } });
  if (tail === '/repository/tree') {
    return json(Object.keys(GITLAB_FILES).map((path) => ({ type: 'blob', path, id: `blob-${path}` })));
  }
  if (tail.startsWith('/repository/files/')) {
    const path = tail.slice('/repository/files/'.length);
    const text = GITLAB_FILES[path];
    if (text === undefined || q.ref !== SHA) return notFound();
    return json({ content: Buffer.from(text).toString('base64'), blob_id: `blob-${path}`, last_commit_id: SHA });
  }
  return notFound(); // `compare` included: the exporter then walks the tree
}

function confluence(rest: string, q: Record<string, string>, origin: string): HttpResult {
  if (rest === '/wiki/api/v2/spaces') return json({ results: q.keys === SPACE.key ? [{ id: SPACE.id, key: SPACE.key }] : [] });
  if (rest === `/wiki/api/v2/spaces/${SPACE.id}/pages`) {
    return json({ results: PAGES.map((p) => ({ id: p.id, title: p.title, version: { number: 1 }, parentId: null })) });
  }
  if (rest === `/wiki/api/v2/spaces/${SPACE.id}/content/labels`) return json({ results: [] });
  const page = PAGES.find((p) => rest === `/wiki/api/v2/pages/${p.id}`);
  if (!page) return notFound();
  return json({
    id: page.id, title: page.title, parentId: null,
    version: { number: 1, createdAt: '2026-12-01T00:00:00Z' },
    body: { export_view: { value: page.html } },
    labels: { results: [] },
    _links: { base: `${origin}/confluence/wiki`, webui: `/spaces/${SPACE.key}/pages/${page.id}` },
  });
}

/**
 * Spec 6 switches. `MOCK_LATENCY_MS` delays every answer. `MOCK_RETRY_AFTER_SECONDS` = n closes the API in
 * alternating n-second windows: a request in a closed window gets 429 with `Retry-After` = the seconds left in
 * that window. Stateless, so it holds across Lambda containers and across a Step Functions wait.
 */
export function rateLimited(nowMs: number, retryAfterSeconds: number): HttpResult | undefined {
  if (!(retryAfterSeconds > 0)) return undefined;
  const window = retryAfterSeconds * 1000;
  const phase = nowMs % (2 * window);
  if (phase >= window) return undefined;
  const left = Math.max(1, Math.ceil((window - phase) / 1000));
  return { statusCode: 429, headers: { 'content-type': 'application/json', 'retry-after': String(left) }, body: '{"message":"429 Too Many Requests"}' };
}

export async function handler(event: HttpEvent): Promise<HttpResult> {
  const latency = Number(process.env.MOCK_LATENCY_MS ?? 0);
  if (latency > 0) await new Promise((resolve) => setTimeout(resolve, latency));
  const limited = rateLimited(Date.now(), Number(process.env.MOCK_RETRY_AFTER_SECONDS ?? 0));
  if (limited) return limited;
  // GitLab sends the project and file path URL-encoded (`meridian%2Fhandbook`), so match on the decoded path.
  const path = decodeURIComponent(event.rawPath);
  const q = event.queryStringParameters ?? {};
  const origin = `https://${event.requestContext.domainName}`;
  if (path.startsWith('/gitlab/')) {
    if (process.env.MOCK_SLOW_GITLAB === 'true') await new Promise((resolve) => setTimeout(resolve, 20_000));
    return gitlab(path.slice('/gitlab'.length), q, origin);
  }
  if (path.startsWith('/confluence/')) return confluence(path.slice('/confluence'.length), q, origin);
  return notFound();
}
