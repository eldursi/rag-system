// Vitest configuration file: defines the unit and fitness test glob so local and CI checks
// execute the same architecture gates.
import { defineConfig } from 'vitest/config';

// Unit tests are colocated in src/; fitness tests live in tests/fitness/*.fitness.test.ts.
// Exports a minimal config because the default environment is sufficient for pure TS modules.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    // Synth-backed tests (static-stacks, silent-limits, env-contract, guardrail-version) build a
    // CDK stack each; under load (a fresh clone, CI, parallel agents) they exceeded the 5 s default
    // and passed alone (2026-11-18 fresh-clone rehearsal). 20 s keeps a hang visible without
    // turning a slow synth into a false failure.
    testTimeout: 20_000,
  },
});
