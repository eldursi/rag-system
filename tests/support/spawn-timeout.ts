// The 1 home for the timeout of tests that spawn a real process (node, bash): process start-up can
// pass the 20 s default (vitest.config.ts) on a loaded machine. Call once at the top of the file.
import { vi } from 'vitest';

export const useSpawnTimeout = (ms = 30_000): void => {
  vi.setConfig({ testTimeout: ms });
};
