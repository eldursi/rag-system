# 05 — Require both prompt placeholders for custom templates

Status: ready-for-agent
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
