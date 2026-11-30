# 82 — Tests leave a cdk.out temp folder behind on every synth

Status: ready-for-agent
Blocked by: none
Plan row: none (repo hygiene, found 2026-11-28)
Spec: ../spec.md

## Problem
On 2026-11-28 the macOS temp folder (`os.tmpdir()`) held 1,673 `cdk.out*` folders, about 44 MB each,
30 GB in total. All were made between 2026-11-27 21:38 and 2026-11-28 00:02, during `pnpm run check` runs.
The owner deleted them by hand. They come back on every test run.

Cause: a CDK `App` without an `outdir` synthesizes into a new `mkdtemp` folder named `cdk.outXXXXXX`
in `os.tmpdir()`, and nothing removes it. `Template.fromStack` triggers that synth.

## Where
- `tests/support/synth.ts`: `synthStacks` (no `outdir` unless the caller passes one), `synthRetrieval`,
  `synthIngestion`. Most synth tests use these helpers.
- `new App()` with no `outdir` in `tests/ingest-all-construct.test.ts`,
  `tests/architecture/sync-machines.architecture.test.ts` and `tests/query-api-construct-required.test.ts`.
- The pattern to copy: `tests/export-allowlist-synth.test.ts` makes each `outdir` with `mkdtempSync`
  and removes them all in `afterAll`.

## Approach
Give every test `App` an `outdir` that the run removes. Keep it to 1 place if possible, for example a
helper in `tests/support/` that makes the `outdir` and registers its removal. Do not share 1 `outdir`
between parallel vitest workers: 2 synths into the same folder can overwrite each other.
`*.architecture.test.ts` files change only to use the helper; their assertions stay the same (rule 9).

## Done when
- [ ] A full `pnpm run check` leaves 0 new `cdk.out*` folders in `os.tmpdir()` (count before and after).
- [ ] No test file calls `new App(` without an `outdir`, or a check enforces that.
- [ ] Green checkpoint passes with the same vitest test count as before.
- [ ] A `docs/decision-log.md` entry records the fix.

## Comments
