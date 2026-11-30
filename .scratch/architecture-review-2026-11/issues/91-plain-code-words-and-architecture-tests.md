# 91 — Plain code words; fitness tests become architecture tests

Status: ready-for-agent
Blocked by: none
Plan row: none (owner decisions D-215 and D-216, 2026-11-30)
Spec: ../spec.md

## Problem
Code-design jargon fills the code comments and agent files: port, adapter, seam, composition root, fitness test,
one-way door, blast radius, fails soft, fails closed, fail open, degraded (D-215 has the plain word for each).

## Scope
- Rename `*.fitness.test.ts` to `*.architecture.test.ts` (`tests/fitness/` to `tests/architecture/`), and update
  AGENTS.md rule 9, `tests/AGENTS.md`, `vitest.config.ts` and every file that names them. Assertions stay the same.
- Comments and the AGENTS.md files: use the plain words.
- Folders and types (owner: rename, D-216): `src/modules/ports/` → `src/modules/interfaces/`, `src/adapters/` →
  `src/aws/` (it also holds the fakes and the HTTP entry: pick the plain name that fits all, and record it),
  `*Port` types → plain names (for example `AnswerGenerationPort` → `AnswerGeneration`, and its AWS
  implementation keeps its own name). Update AGENTS.md rule 3, the eslint layering rule,
  `tests/fitness/no-aws-in-core.fitness.test.ts`, `src/AGENTS.md`, `docs/system/architecture.md` and the
  architecture diagrams. Do it in 1 commit with no logic change.

## Done when
- [ ] `grep -rniwE "fitness|seam|composition root|one-way door|blast radius|fails? (soft|closed|open)" --include='*.ts' --include='*.py' --include='*.md' . --exclude-dir=node_modules --exclude-dir=archive` finds only history notes.
- [ ] Green checkpoint passes with the same test counts.

## Comments
