import { useMemo } from 'react';
import { configApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';
import { RagClient } from '@rag/chat-core';

/** Default `apiBaseUrl` — Backstage's built-in `proxy-backend` path (see README for `app-config.yaml`). */
export const DEFAULT_RAG_API_BASE_URL = '/api/proxy/rag';

/**
 * Builds a `RagClient` wired to Backstage config + Backstage's `fetchApi`.
 *
 * - `apiBaseUrl` is read from `config.getOptionalString('rag.apiBaseUrl')`,
 *   defaulting to the Backstage proxy path so the plugin works out of the
 *   box for any app that follows the README's `app-config.yaml` snippet.
 * - `fetchApi.fetch` (not the bare global `fetch`) is passed as `fetchImpl`
 *   so requests carry whatever auth/identity Backstage's fetch wrapper
 *   injects (e.g. for authenticated proxy calls) — see
 *   https://backstage.io/docs/reference/core-plugin-api.fetchapi/ (`FetchApi.fetch` is
 *   typed as `typeof fetch`, the exact shape `RagClient` accepts, so no adapter is needed).
 */
export function useRagClient(): RagClient {
  const configApi = useApi(configApiRef);
  const fetchApi = useApi(fetchApiRef);

  const apiBaseUrl = configApi.getOptionalString('rag.apiBaseUrl') ?? DEFAULT_RAG_API_BASE_URL;

  return useMemo(
    () => new RagClient({ apiBaseUrl, fetchImpl: fetchApi.fetch }),
    [apiBaseUrl, fetchApi]
  );
}
