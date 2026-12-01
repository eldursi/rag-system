// Unit tests sit next to their code in src/ and contracts/; repo and architecture tests live in tests/.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'contracts/**/*.test.ts', 'tests/**/*.test.ts'],
    // Synth-backed tests build a CDK stack each and can pass 5 s under load; 20 s still shows a hang.
    testTimeout: 20_000,
  },
});
