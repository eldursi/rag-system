// Unit tests sit next to their code in src/ and contracts/; the ingestion tests live in ingestion/tests/;
// repo and architecture tests live in tests/.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'contracts/**/*.test.ts', 'ingestion/**/*.test.ts', 'tests/**/*.test.ts', 'eval/**/*.test.ts'],
    // Synth-backed tests build a CDK stack each and can pass 5 s under load; 20 s still shows a hang.
    testTimeout: 20_000,
  },
});
