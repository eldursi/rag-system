// Flat ESLint config. Deliberately minimal (don't reinvent / don't over-configure): the one
// rule that earns its place is the no-AWS-in-core ban (invariant #2). The richer no-AWS scan
// also runs as a fitness test, which is the authoritative guard.
import tseslint from 'typescript-eslint';

const AWS_IMPORT_PATTERNS = ['@aws-sdk/*', 'aws-cdk-lib', 'aws-cdk-lib/*', '@aws-cdk/*', 'aws-cdk'];

export default [
  // `frontend/**` is a SEPARATE npm workspace with its own lint/build tooling (React/Vite/Backstage);
  // the root (backend/CDK) lint must not reach into it.
  { ignores: ['cdk.out/**', 'node_modules/**', 'dist/**', 'site/**', '.venv/**', '.venv-docs/**', 'frontend/**'] },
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
