// JiraLiveData tests: exercise the production LiveDataPort adapter against a MOCK JiraHttp so the
// read-only/time-boxed/fail-soft semantics are proven with ZERO network calls (ADR-0013).
import { describe, it, expect } from 'vitest';
import { JiraLiveData } from './jira-live-data.js';
import type { JiraHttp, JiraHttpResponse } from './client.js';

function mockHttp(
  handler: (path: string) => JiraHttpResponse | Promise<JiraHttpResponse>,
): JiraHttp & { paths: string[] } {
  const paths: string[] = [];
  return {
    paths,
    async get(path: string): Promise<JiraHttpResponse> {
      paths.push(path);
      return handler(path);
    },
  };
}

function issue(summary: string, status: string): JiraHttpResponse {
  return { status: 200, json: async () => ({ fields: { summary, status: { name: status } } }) };
}

describe('JiraLiveData', () => {
  it('maps issue fields into LiveContext', async () => {
    const http = mockHttp(() => issue('Login is broken', 'In Progress'));
    const res = await new JiraLiveData(http).fetch(['ABC-1']);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value).toEqual([{ issueKey: 'ABC-1', summary: 'Login is broken', status: 'In Progress' }]);
  });

  it('is read-only (only ever issues GETs to the issue endpoint)', async () => {
    const http = mockHttp(() => issue('x', 'Done'));
    await new JiraLiveData(http).fetch(['ABC-1']);
    expect(http.paths).toEqual(['/rest/api/3/issue/ABC-1?fields=summary,status']);
  });

  it('returns empty for no keys without calling Jira', async () => {
    const http = mockHttp(() => issue('x', 'Done'));
    const res = await new JiraLiveData(http).fetch([]);
    expect(res).toEqual({ ok: true, value: [] });
    expect(http.paths).toEqual([]);
  });

  it('dedupes repeated keys', async () => {
    const http = mockHttp(() => issue('x', 'Done'));
    await new JiraLiveData(http).fetch(['ABC-1', 'ABC-1']);
    expect(http.paths).toHaveLength(1);
  });

  it('omits 404 issues rather than failing (best-effort enrichment)', async () => {
    const http = mockHttp((p) => (p.includes('GONE-9') ? { status: 404, json: async () => ({}) } : issue('ok', 'Open')));
    const res = await new JiraLiveData(http).fetch(['ABC-1', 'GONE-9']);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.map((c) => c.issueKey)).toEqual(['ABC-1']);
  });

  it('returns ok([]) when every key is a 404 (nothing to add, not an error)', async () => {
    const http = mockHttp(() => ({ status: 404, json: async () => ({}) }));
    const res = await new JiraLiveData(http).fetch(['NOPE-1']);
    expect(res).toEqual({ ok: true, value: [] });
  });

  it('returns partial results when some issues succeed and others fail (fail-soft)', async () => {
    const http = mockHttp((p) => (p.includes('A-1') ? issue('ok', 'Open') : { status: 500, json: async () => ({}) }));
    const res = await new JiraLiveData(http).fetch(['A-1', 'B-2']);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.map((c) => c.issueKey)).toEqual(['A-1']);
  });

  it('maps a total 5xx/auth outage to live/unavailable', async () => {
    const http = mockHttp(() => ({ status: 503, json: async () => ({}) }));
    const res = await new JiraLiveData(http).fetch(['A-1']);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('live/unavailable');
  });

  it('maps a timeout (TimeoutError) to live/timeout', async () => {
    const http = mockHttp(() => {
      const e = new Error('timed out');
      e.name = 'TimeoutError';
      throw e;
    });
    const res = await new JiraLiveData(http, { timeoutMs: 10 }).fetch(['A-1']);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('live/timeout');
  });

  it('defaults missing summary/status without throwing', async () => {
    const http = mockHttp(() => ({ status: 200, json: async () => ({ fields: {} }) }));
    const res = await new JiraLiveData(http).fetch(['A-1']);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value[0]).toEqual({ issueKey: 'A-1', summary: '', status: 'Unknown' });
  });

  it('maps 401/403 (auth/permission) to unavailable', async () => {
    for (const status of [401, 403]) {
      const http = mockHttp(() => ({ status, json: async () => ({}) }));
      const res = await new JiraLiveData(http).fetch(['A-1']);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.kind).toBe('live/unavailable');
    }
  });

  it('treats invalid JSON as unavailable, not a thrown error (Codex L)', async () => {
    const http = mockHttp(() => ({
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token');
      },
    }));
    const res = await new JiraLiveData(http).fetch(['A-1']);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('live/unavailable');
  });

  it('uses Jira canonical key when it differs from the requested key (Codex M3)', async () => {
    // Requested OLD-1, but Jira moved it to NEW-9 and echoes the canonical key.
    const http = mockHttp(() => ({ status: 200, json: async () => ({ key: 'NEW-9', fields: { summary: 's', status: { name: 'Open' } } }) }));
    const res = await new JiraLiveData(http).fetch(['OLD-1']);
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value[0].issueKey).toBe('NEW-9');
  });

  it('caps fan-out at maxIssues (Codex M1)', async () => {
    const http = mockHttp(() => issue('x', 'Open'));
    await new JiraLiveData(http, { maxIssues: 2 }).fetch(['A-1', 'B-2', 'C-3', 'D-4']);
    expect(http.paths).toHaveLength(2);
  });

  it('returns live/timeout if the http client hangs past the deadline (Codex M1)', async () => {
    // A JiraHttp that ignores the abort signal and never resolves must not stall the adapter.
    const http: JiraHttp = { get: () => new Promise<JiraHttpResponse>(() => {}) };
    const res = await new JiraLiveData(http, { timeoutMs: 10 }).fetch(['A-1']);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('live/timeout');
  });

  it('rejects invalid timeout/maxIssues config at construction, not across the boundary (Codex M2)', () => {
    const http = mockHttp(() => issue('x', 'Open'));
    expect(() => new JiraLiveData(http, { timeoutMs: -1 })).toThrow(/timeoutMs/);
    expect(() => new JiraLiveData(http, { timeoutMs: Number.NaN })).toThrow(/timeoutMs/);
    expect(() => new JiraLiveData(http, { maxIssues: 0 })).toThrow(/maxIssues/);
  });
});
