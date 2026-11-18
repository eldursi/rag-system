// Registers the Backstage plugin and its "Ask the docs" routable page.
import { createPlugin, createRoutableExtension } from '@backstage/core-plugin-api';
import { rootRouteRef } from './routes.js';

/**
 * The RAG Backstage frontend plugin. Registers a single routable page
 * ("Ask the docs") bound to `rootRouteRef`. Consumes `@rag/chat-core` for
 * the API client/types/hooks; renders with Backstage-native Material-UI
 * (never `@rag/chat-ui`'s own scoped stylesheet, which would clash with
 * the host app's MUI theme).
 */
export const ragPlugin = createPlugin({
  id: 'rag',
  routes: {
    root: rootRouteRef,
  },
});

/**
 * The routable "Ask the docs" page extension. Mount it in the host app, e.g.:
 *
 * ```tsx
 * // packages/app/src/App.tsx
 * import { RagPage } from '@internal/plugin-rag';
 * <Route path="/rag" element={<RagPage />} />
 * ```
 */
export const RagPage = ragPlugin.provide(
  createRoutableExtension({
    name: 'RagPage',
    component: () => import('./components/RagPage/index.js').then((m) => m.RagPage),
    mountPoint: rootRouteRef,
  })
);
