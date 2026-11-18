// Registers the classic Backstage plugin `rag` and its 2 extensions (D-90): the floating widget
// for the app root (primary) and the routable page (secondary).
import {
  createComponentExtension,
  createPlugin,
  createRoutableExtension,
} from '@backstage/core-plugin-api';
import { rootRouteRef } from './routes.js';

/**
 * The RAG Backstage frontend plugin. Both extensions render `@rag/chat-ui`'s `<RagChat>` through
 * a Material-UI theme bridge, and call the rag backend plugin through `discoveryApi`/`fetchApi`.
 */
export const ragPlugin = createPlugin({
  id: 'rag',
  routes: {
    root: rootRouteRef,
  },
});

/**
 * The floating "Ask the docs" widget: a button bottom-right that opens a side panel. Not routable.
 * Mount it once, outside the route tree, next to `<SignalsDisplay />`:
 *
 * ```tsx
 * // packages/app/src/App.tsx
 * import { RagChatWidget } from '@internal/plugin-rag';
 * app.createRoot(<> ... <SignalsDisplay /> <RagChatWidget /> <AppRouter>...</AppRouter> </>)
 * ```
 */
export const RagChatWidget = ragPlugin.provide(
  createComponentExtension({
    name: 'RagChatWidget',
    component: {
      lazy: () => import('./components/RagChatWidget/index.js').then((m) => m.RagChatWidget),
    },
  })
);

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
