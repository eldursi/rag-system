// Result tests: lock the tiny local Result helper behavior so the project-wide no-throw error
// channel remains predictable without pulling in a larger Either library.
import { describe, it, expect } from 'vitest';
import { ok, err, match, type Result } from './result.js';

// Groups the minimal Result API by constructor and matching behavior.
describe('Result', () => {
  // Verifies match handles both arms explicitly, because orchestration code should not forget
  // either success or error paths.
  it('match handles both arms', () => {
    const good: Result<number, string> = ok(2);
    const bad: Result<number, string> = err('e');
    expect(match(good, { ok: (v) => `v=${v}`, err: (e) => `err=${e}` })).toBe('v=2');
    expect(match(bad, { ok: (v) => `v=${v}`, err: (e) => `err=${e}` })).toBe('err=e');
  });
});
