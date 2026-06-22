// Result tests: lock the tiny local Result helper behavior so the project-wide no-throw error
// channel remains predictable without pulling in a larger Either library.
import { describe, it, expect } from 'vitest';
import { ok, err, isOk, isErr, match, map, type Result } from './result.js';

// Groups the minimal Result API by constructor, matching, and mapping behavior.
describe('Result', () => {
  // Verifies the constructors and type guards agree, because callers rely on narrowing instead
  // of exceptions across module boundaries.
  it('constructs and narrows ok/err', () => {
    expect(isOk(ok(1))).toBe(true);
    expect(isErr(err('boom'))).toBe(true);
  });

  // Verifies match handles both arms explicitly, because orchestration code should not forget
  // either success or error paths.
  it('match handles both arms', () => {
    const good: Result<number, string> = ok(2);
    const bad: Result<number, string> = err('e');
    expect(match(good, { ok: (v) => `v=${v}`, err: (e) => `err=${e}` })).toBe('v=2');
    expect(match(bad, { ok: (v) => `v=${v}`, err: (e) => `err=${e}` })).toBe('err=e');
  });

  // Verifies map only transforms success values, because errors should pass through unchanged
  // between port calls.
  it('map transforms ok and passes err through', () => {
    const good: Result<number, string> = ok(3);
    const bad: Result<number, string> = err('e');
    expect(map(good, (v: number) => v + 1)).toEqual(ok(4));
    expect(map(bad, (v: number) => v + 1)).toEqual(err('e'));
  });
});
