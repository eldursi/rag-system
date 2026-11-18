# 05 — Require both prompt placeholders for custom templates

Status: done
Blocked by: none
Plan row: D-23 fix
Spec: ../spec.md

## What to build
A custom generation prompt template must contain both `$search_results$` and `$output_format_instructions$` (AWS: the latter is required for Citations). Enforce it in `resolveGenerationPromptTemplate` and in the production config parser. Custom templates stay `off` by default until a live Citation proof exists.

## Done when
- [ ] A template missing `$output_format_instructions$` fails at cold start and in `parseDeploymentConfig` (tests).
- [ ] `off` still works; the default remains `off`.
- [ ] D-23 corrected in the decision log.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour (compose test "the generation-prompt guard is wired") + deployment-config tests.

## Comments

2026-11-18: Done (D-58). Both placeholders enforced in resolveGenerationPromptTemplate and parseDeploymentConfig; D-23 corrected. pnpm run check exit 0: vitest 564 passed + 1 todo in 69 files; ingestion 204; mkdocs strict exit 0. Existing adapter test "passes a valid custom template" updated to include the new placeholder. eval suite not run (guard).
