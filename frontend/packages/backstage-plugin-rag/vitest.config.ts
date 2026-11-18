import { defineConfig } from 'vitest/config';

// Deliberately leaner than the `@rag/chat-ui` config next door. This package installs from its own
// pnpm root and lock file (`pnpm run backstage:install`, D-46), so every dependency added here is one
// more thing that install has to satisfy.
// esbuild's automatic JSX transform removes the need for @vitejs/plugin-react, and plain vitest
// assertions remove the need for @testing-library/jest-dom.
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: {
    // ONE React, or hooks return null.
    //
    // `@rag/chat-core` is a `file:` dependency, so node_modules/@rag/chat-core is a SYMLINK to the
    // workspace package - which resolves its own React from `frontend/node_modules`, a different
    // copy from this package's. The component then used one React while `useRagQuery` used
    // another, and every test died on "Cannot read properties of null (reading 'useState')".
    //
    // This is not a test-only fiction. React is a peerDependency here precisely because the
    // Backstage HOST supplies the single copy at runtime; pinning both to this package's React is
    // what that arrangement looks like when there is no host.
    // `dedupe` and not `alias`: a Vite string alias is a PREFIX replacement, so aliasing "react"
    // also rewrote "react/jsx-dev-runtime" to a path that does not exist, and nothing ran at all.
    dedupe: ['react', 'react-dom'],
  },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['test/**/*.test.{ts,tsx}'],
    // `@rag/chat-ui` imports its own `styles.css`. Node cannot load CSS, so Vite must transform
    // the package instead of handing it to Node; a Backstage host's bundler does the same.
    server: { deps: { inline: ['@rag/chat-ui'] } },
  },
});
