// Result is the project-wide error channel (CLAUDE.md invariant #4): failures are
// discriminated unions carried in a Result, never thrown across a module boundary.
// Keeping this tiny and dependency-free is deliberate — no Either library is warranted
// (don't reinvent, but also don't pull a lib in for ~15 lines).

export type Ok<T> = { readonly ok: true; readonly value: T };
export type Err<E> = { readonly ok: false; readonly error: E };
export type Result<T, E> = Ok<T> | Err<E>;

// Constructs a successful Result arm so callers return values without throwing.
export const ok = <T>(value: T): Ok<T> => ({ ok: true, value });

// Constructs a failed Result arm so typed errors stay explicit at module boundaries.
export const err = <E>(error: E): Err<E> => ({ ok: false, error });

// Narrows a Result to the success arm for callers that prefer branch checks over match().
export const isOk = <T, E>(r: Result<T, E>): r is Ok<T> => r.ok;

// Narrows a Result to the error arm for exhaustive handling in tests and adapters.
export const isErr = <T, E>(r: Result<T, E>): r is Err<E> => !r.ok;

// match: exhaustively handle both arms, so call sites stay branch-explicit.
export const match = <T, E, A>(
  r: Result<T, E>,
  on: { ok: (v: T) => A; err: (e: E) => A },
): A => (r.ok ? on.ok(r.value) : on.err(r.error));

// Transforms only the success value, because errors should pass through unchanged across
// orchestration steps.
export const map = <T, E, U>(r: Result<T, E>, f: (v: T) => U): Result<U, E> =>
  r.ok ? ok(f(r.value)) : r;
