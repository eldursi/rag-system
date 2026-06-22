// Vitest configuration file: defines the unit and fitness test glob so local and CI checks
// execute the same architecture gates.
import { defineConfig } from 'vitest/config';

// Unit tests are colocated in src/; fitness tests live in tests/fitness/*.fitness.test.ts.
// Exports a minimal config because the default environment is sufficient for pure TS modules.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
  },
});
