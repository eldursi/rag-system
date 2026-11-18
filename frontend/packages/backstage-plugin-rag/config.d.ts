// Frontend configuration schema of @internal/plugin-rag (D-91). Backstage reads it through
// `configSchema` in package.json. The backend plugin owns the other `rag.*` keys (`apiBaseUrl`,
// `timeoutMs`, `apiProtection`); none of them reaches the browser.
export interface Config {
  rag?: {
    /**
     * How the browser reaches Ask the docs.
     * - `backend` (default): the rag backend plugin at `/api/rag`, with the user's Backstage sign-in.
     * - `proxy`: the documented fallback, the Backstage proxy endpoint `/api/proxy/rag`.
     * @visibility frontend
     */
    transport?: 'backend' | 'proxy';
  };
}
