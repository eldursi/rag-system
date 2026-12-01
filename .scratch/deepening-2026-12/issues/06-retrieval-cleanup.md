# 06 — Retrieval cleanup (after T3)

Status: ready-for-agent
Blocked by: 03
Spec: ../spec.md (Rules, Verification)

## What to build
- Delete `src/implementations/bedrock/knowledge-base-retrieval.ts`.
- Move `Retriever`, `Retrieved`, `DEFAULT_NUMBER_OF_RESULTS` and a direct vector-to-Passage mapping into `src/implementations/s3vectors/hybrid-retrieval.ts`. No KB-shaped object is built any more.
- Move `retrieval-error-map.ts` next to it if only retrieval uses it.
- Check why `KNOWLEDGE_BASE_ID` is still required while nothing reads it ("readBy none", D-235). Drop it if no reason is recorded.
- **Tests:**
  - The `knowledge-base-retrieval.test.ts` cases move to `hybrid-retrieval.test.ts`, keeping the same Passage expectations: object key, score and source location.
  - `tests/document-metadata-contract.test.ts` passes.

## Done when
- The new tests above fail first for the intended reason, then pass.
- The 4 green-checkpoint commands exit 0; counts only rise, except tests replaced at the new interface.
- Infra tickets: the template-equality diff (spec Verification 3) shows no resource or logical-ID change beyond the ones named here.
- A `docs/decision-log.md` entry records the change.

## Comments
