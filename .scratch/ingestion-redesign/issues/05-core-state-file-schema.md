# 05 - Core: state file schema and parser

Status: ready-for-agent
Blocked by: 02
Spec: ../spec.md (sections 2.2, 2.11; DR-1, DR-7, DR-13)

## What to build
`ingestion/core/state.ts`, pure (no AWS, no `process.env`). A new file; `engine-state.ts` stays until ticket 17.
- Types for the state file of spec 2.2: `lease`, `cursor` (GitLab or Confluence form), `docs`, `heldBack` (`{v, reason, at, run}`), `failures` (`{v, count, run}`), `unreadable`, `refetch`, `inFlight`, `listing` (stage `listing` with `kind`, `target`, `phase`, `next`, `found`, and for the Confluence `labelPages` phase `labelId` (required) and `labelled`; stage `fetching` with `kind`, `target`, `pending`).
- Every `v` is a non-empty string: a blob id, a Confluence token, or `commit:<sha>`. The parser rejects `""`. A `pending` ref may carry `v: null` (unknown before the read) and nothing else may (DR-13).
- `emptyState(source, scope)`.
- `parseState(source, scope, text)`: strict. Any other shape, an unknown field, a wrong type, or a `source` or `scope` that differs from the arguments throws `StateCorruptError` (set `name`). A key in `docs` must be a relative key (no leading `/`, no `..`).
- `serializeState(state)`: `stableJson`, so equal states give equal bytes.
- `stateKey(source, scope)`, `scopePrefix(source, scope)` (`gitlab/<project>/`, `confluence/<space>/`), `documentKey(source, scope, relativeKey)` and its inverse: the 1 home for key rules.
- A contract file `contracts/ingestion-state.contract.json` with the example of spec 2.2 and the field list, and a test that the example parses and re-serialises byte for byte.
- Define `ListingUnavailable` and `PermanentDocumentError` here or in `errors.ts` (1 home) as new exports; the old ones stay where they are until ticket 17.

Failing tests first (RQ-21, RQ-22): a saved Confluence listing in phase `labelPages` round-trips with its `labelId` and `labelled`, and one without `labelId` is `StateCorruptError` (the state a call saves after it found the label and paused before its first labelled-page request); garbage text, a wrong `scope`, a missing field, an extra field, an absolute key and an empty `v` each throw `StateCorruptError`; a good example round-trips; `serializeState(parseState(x)) === x`; `documentKey` and its inverse agree for both sources, including a project with `/` and a space key.

## Done when
- [ ] The failing tests exist, failed for the right reason, and pass.
- [ ] The contract example and the parser agree (test).
- [ ] Coverage of `state.ts` at least 90 % lines and branches.
- [ ] Hand mutation check: let `parseState` accept an unknown field, a test fails; let it accept `v: ""`, a test fails; restore.
- [ ] Green checkpoint with test counts.

## Test seam
Pure functions. No fakes.

## Comments
