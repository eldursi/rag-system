# 02 — Port the pure ingestion core to TypeScript

Status: ready-for-agent
Blocked by: 01
Spec: ../spec.md (sections 3 F2-F7 F17, 4, 5 R2 R8 R9)

## What to build
`ingestion/core/` in TypeScript, with no `@aws-sdk` import: the metadata file (typed attributes,
`serializeMetadata`, `checkBudget`, `fit`, `markDeprecated`, `parseEpoch`), GitLab content
(front matter, identifiers, `normalize`, `cleanMarkdown`, object keys, `buildMetadata`), Confluence
content (`pageText`, `pageKey`, `buildPageMetadata`), and the engine's pure part (`planCheckpoint`,
`finishState`, `encodeCheckpoint`, `decodeCheckpoint`, `checkDocument`, `readableText`), plus
`stableJson` (sorted keys) and `utcIso` (whole seconds, truncated, `Z`). Native JavaScript formats;
no byte parity with Python (D2). Python stays in place until ticket 06.

Add `ingestion` to `tsconfig.json` and `vitest.config.ts`. Extend
`tests/architecture/no-aws-in-core.architecture.test.ts` and the ESLint `no-restricted-imports`
rule to `ingestion/core/**`.

## Done when
- [ ] TypeScript twins, with the same test names, of `test_plan_sync`, `test_sync_state`,
      `test_checkpoint_golden` (fixture regenerated from the TypeScript), `test_common`,
      `test_metadata_module`, `test_metadata_size_budget`, `test_metadata_identifiers`,
      `test_content`, `test_confluence_content`, `test_document_metadata_contract`.
- [ ] A checklist in Comments maps each Python test to its twin or a written reason to drop it.
- [ ] `utcIso` output equals the `ISO_SECONDS` format of `infra/constructs/sync-steps.ts` (R2).
- [ ] `checkBudget` measures `Buffer.byteLength` of the exact string written; tests at 920, 921 and
      922 bytes, with multi-byte titles (R9).
- [ ] A test fails when `ingestion/core` imports `@aws-sdk`.
- [ ] Green checkpoint, all 4, with test counts.

## Test seam
Vitest, pure functions.

## Comments
