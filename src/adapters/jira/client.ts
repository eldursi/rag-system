// Jira Cloud HTTP client factory. A deliberately tiny seam (`JiraHttp`) so the adapter
// (jira-live-data.ts) is unit-testable with a mock and makes zero network calls in tests
// (ADR-0013 discipline). Auth (Basic email:api-token) is baked in here, so the adapter never
// touches credentials.
//
// No AWS SDK here (this is the Jira boundary, not AWS) — but it still lives under adapters/**,
// honouring invariant #2 (core/modules stay dependency-free of I/O).

export interface JiraHttpResponse {
  readonly status: number;
  json(): Promise<unknown>;
}

// Narrow surface the adapter depends on: a single GET with an abort signal for time-boxing.
export interface JiraHttp {
  get(path: string, signal: AbortSignal): Promise<JiraHttpResponse>;
}

export interface JiraClientConfig {
  readonly baseUrl: string; // e.g. https://your-org.atlassian.net
  readonly email: string;
  readonly apiToken: string;
}

// Builds a fetch-backed JiraHttp. No request is made at construction time (no side effects), so
// wiring this in the composition root stays inert until a query actually needs live context.
export function makeJiraHttp(config: JiraClientConfig): JiraHttp {
  const auth = Buffer.from(`${config.email}:${config.apiToken}`).toString('base64');
  const base = config.baseUrl.replace(/\/+$/, '');
  return {
    async get(path: string, signal: AbortSignal): Promise<JiraHttpResponse> {
      const res = await fetch(`${base}${path}`, {
        method: 'GET', // read-only (ticket #13) — never mutate Jira
        headers: { Authorization: `Basic ${auth}`, Accept: 'application/json' },
        signal,
      });
      return { status: res.status, json: () => res.json() as Promise<unknown> };
    },
  };
}
