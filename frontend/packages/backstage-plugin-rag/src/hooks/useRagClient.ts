// Builds the `RagClient` both the widget and the page use. By default it calls the
// rag backend plugin (`/api/rag/query`, `/api/rag/feedback`), which forwards to the RAG API.
// In API mode `none` Backstage is the intended route, not an enforced boundary (ADR-0019).
import { useMemo } from 'react';
import { configApiRef, discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';
import { RagClient } from '@rag/chat-core';

/** The plugin id of the rag backend plugin, and the Backstage proxy endpoint name for the fallback. */
export const RAG_PLUGIN_ID = 'rag';

/**
 * Builds a `RagClient` wired to Backstage's own APIs.
 *
 * - `discoveryApi.getBaseUrl('rag')` finds the rag backend plugin, also when the app and the
 *   backend are served from different origins. It is async, so `RagClient` takes a resolver and
 *   resolves the URL per request.
 * - `rag.transport: 'proxy'` (frontend config, see `config.d.ts`) is the documented fallback: the
 *   Backstage proxy endpoint `/api/proxy/rag`. Any other value, or none, means the backend plugin.
 * - `fetchApi.fetch` carries the user's Backstage identity token, which the backend plugin
 *   requires. It is wrapped rather than passed by reference: a detached method loses its `this`.
 */
export function useRagClient(): RagClient {
  const configApi = useApi(configApiRef);
  const discoveryApi = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);

  const viaProxy = configApi.getOptionalString('rag.transport') === 'proxy';

  return useMemo(
    () =>
      new RagClient({
        apiBaseUrl: viaProxy
          ? async () => `${await discoveryApi.getBaseUrl('proxy')}/${RAG_PLUGIN_ID}`
          : () => discoveryApi.getBaseUrl(RAG_PLUGIN_ID),
        fetchImpl: (input, init) => fetchApi.fetch(input, init),
      }),
    [viaProxy, discoveryApi, fetchApi]
  );
}
