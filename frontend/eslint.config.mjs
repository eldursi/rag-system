// Flat ESLint config for the frontend workspace.
//
// Why this exists at all: the root `eslint.config.mjs` ignores `frontend/**`, justified as "a
// SEPARATE npm workspace with its own lint/build tooling". That was true of build and test and
// false of lint - there was no config and no `lint` script in any of the five package.json files,
// so `RagChat.tsx` carried an `eslint-disable-next-line react-hooks/exhaustive-deps` suppressing a
// rule nothing ran. Three real defects lived here behind that gap: a focusable <button> with no
// handler, a disabled input that dropped focus on submit, and an unguarded IME Enter.
//
// Deliberately minimal, following ADR-0014's test - a dependency must remove more than it adds.
// Only two rule sets earn their place, and both are here because they catch bugs a user can FEEL:
//
//   - react-hooks       the stale-closure / missing-dependency class, which is the one the
//                       decorative disable comment was gesturing at.
//   - jsx-a11y          would have caught the dead citation button on its own.
//
// No stylistic rules. No formatter. Those are taste, they generate churn, and nothing here has
// been suffering for want of them.
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      'packages/backstage-plugin-rag/dist/**',
      // Its own isolated install (`pnpm run backstage:install`) puts a second tree here.
      'packages/backstage-plugin-rag/node_modules/**',
      'eslint.config.mjs',
    ],
  },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { ecmaFeatures: { jsx: true }, sourceType: 'module' },
    },
    plugins: { 'react-hooks': reactHooks, 'jsx-a11y': jsxA11y },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.flatConfigs.recommended.rules,
    },
  },
];
