// Flat ESLint config. Deliberately minimal (don't reinvent / don't over-configure): the one
// rule that earns its place is the no-AWS-in-core ban (invariant #2). The richer no-AWS scan
// also runs as a fitness test, which is the authoritative guard.
import tseslint from 'typescript-eslint';

const AWS_IMPORT_PATTERNS = ['@aws-sdk/*', 'aws-cdk-lib', 'aws-cdk-lib/*', '@aws-cdk/*', 'aws-cdk'];

export default [
  // `frontend/**` is a SEPARATE npm workspace with its own tooling (React/Vite/Backstage); the
  // root (backend/CDK) lint must not reach into it. That claim used to be half true - the frontend
  // had its own build and test and NO lint at all, so this line read as a delegation to something
  // that did not exist. It does now: `frontend/eslint.config.mjs` runs react-hooks and jsx-a11y
  // with `--max-warnings 0`, wired into the required `frontend` CI job.
  // `.claude/**` covers agent worktrees, which git places INSIDE the repo. Without it, `eslint .`
  // walks another worktree's built `frontend/` output - and the existing `frontend/**` pattern is
  // root-anchored, so it does not match `.claude/worktrees/*/frontend/`. That made the root
  // checkpoint fail on a rule this config does not even load, for a file nobody edited.
  { ignores: ['cdk.out/**', 'node_modules/**', 'dist/**', 'site/**', '.venv/**', '.venv-docs/**', 'frontend/**', '.claude/**'] },
  {
    files: ['**/*.ts'],
    languageOptions: { parser: tseslint.parser },
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {},
  },
  {
    // Invariant #2: no AWS SDK / CDK imports in core or modules - AWS only in adapters.
    files: ['src/core/**/*.ts', 'src/modules/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: AWS_IMPORT_PATTERNS }],
    },
  },
];
