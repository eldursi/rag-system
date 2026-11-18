// Builds a `RagClient` that calls the RAG API through the Backstage proxy (ADR-0019:
// the intended route, not an enforced boundary). The base URL comes from `discoveryApi`.
import { useMemo } from 'react';
import { configApiRef, discoveryApiRef, fetchApiRef, useApi } from '@backstage/core-plugin-api';
import { RagClient } from '@rag/chat-core';

/** The proxy endpoint name this plugin expects in `app-config.yaml` (`/api/proxy/rag`). */
export const RAG_PROXY_ENDPOINT = 'rag';

/**
 * Builds a `RagClient` wired to Backstage's own APIs.
 *
 * - **`discoveryApi` resolves the proxy URL**, rather than hardcoding `/api/proxy/rag`. That path
 *   is only correct when the frontend and backend share an origin. Plenty of real deployments
 *   serve the app and the backend from different hosts (`app.baseUrl` != `backend.baseUrl`), and
 *   there a root-relative path resolves against the APP origin and 404s. `discoveryApi` exists
 *   precisely to answer "where is this backend actually?" and is the documented way for a plugin
 *   to reach the proxy. It is async, which is why `RagClient` takes a resolver rather than a
 *   string - the client stays constructible synchronously and resolves per request.
 * - `rag.apiBaseUrl` still overrides, for a host that fronts the RAG API some other way.
 * - `fetchApi.fetch` (not the bare global) carries whatever auth/identity Backstage injects. It is
 *   wrapped rather than passed by reference: detaching a method drops its `this`, which works for
 *   the default implementation but breaks any `FetchApi` implemented as a class method.
 */
export function useRagClient(): RagClient {
  const configApi = useApi(configApiRef);
  const discoveryApi = useApi(discoveryApiRef);
  const fetchApi = useApi(fetchApiRef);

  const configuredBaseUrl = configApi.getOptionalString('rag.apiBaseUrl');

  return useMemo(
    () =>
      new RagClient({
        apiBaseUrl:
          configuredBaseUrl ??
          (async () => `${await discoveryApi.getBaseUrl('proxy')}/${RAG_PROXY_ENDPOINT}`),
        fetchImpl: (input, init) => fetchApi.fetch(input, init),
      }),
    [configuredBaseUrl, discoveryApi, fetchApi]
  );
}
