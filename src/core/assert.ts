// Exhaustiveness helpers for core discriminated unions. This file stays dependency-free so
// domain modules can use it without pulling framework or AWS concerns into core.

// assertNever is a compile-time exhaustiveness guard for discriminated unions (AGENTS.md rule 4).
// Call it in the `default` arm of a switch over a tagged union so adding a new member forces
// every switch to handle it.
export function assertNever(x: never): never {
  throw new Error(`Unhandled discriminated-union member: ${JSON.stringify(x)}`);
}
