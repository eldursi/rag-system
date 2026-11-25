// The plugin's route reference, which the host app binds to a path.
import { createRouteRef } from '@backstage/core-plugin-api';

/**
 * The root route for the RAG "Ask the docs" page. Host apps bind this to a
 * path via `<Route path="/ask-docs" element={<RagPage />} />` (or via the sidebar
 * config) in `packages/app/src/App.tsx` — see the README for the exact wiring.
 */
export const rootRouteRef = createRouteRef({
  id: 'rag',
});
