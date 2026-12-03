# 06 — Remove Python ingestion and update the docs

Status: ready-for-agent
Blocked by: 05
Spec: ../spec.md (sections 5 R13, 6 step 6)

## What to build
Delete `ingestion/**/*.py`, `ingestion/requirements.txt`, the 2 Python sample scripts and the
Python test fakes. Remove the `ingestion` job from `.gitlab-ci.yml` and its row in
`docs/RUNBOOK.md` "CI verification jobs", and the `ingestion` line of the green checkpoint. Remove
the `.claude/settings.json` allow entry for the Python suite. Keep `.python-version`: `eval/` and
the docs builder (`zensical`) still need it.

Update every doc that names Python ingestion files or classes: root `AGENTS.md` (area list, green
checkpoint, Commands), `ingestion/AGENTS.md` (rewrite for TypeScript), `infra/AGENTS.md`,
`docs/system/architecture.md`, `docs/system/system-map.md`, `docs/RUNBOOK.md` (error names such as
`KeyError` and `ValueError`), `docs/system/failure-modes.md`, `docs/ci-pipeline.md`. Add the switch steps of spec section 8 to `DEPLOYER.md` (ticket 08 uses them).

## Done when
- [ ] `git ls-files 'ingestion/*.py'` is empty.
- [ ] `grep -rn "\.py\b" docs AGENTS.md infra/AGENTS.md ingestion/AGENTS.md` finds no ingestion
      file (eval and archived docs excepted).
- [ ] The green checkpoint in `AGENTS.md` has 3 commands for the backend (`pnpm run check`, eval,
      zensical).
- [ ] Green checkpoint with test counts; `zensical build --strict` exits 0.

## Test seam
Full checkpoint plus doc tests (`doc-drift`, `toolchain-*`).

## Comments
