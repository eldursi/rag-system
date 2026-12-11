# 01 - The evaluation scorer, judges and drafting assistant run on TypeScript

Status: ready-for-agent
Blocked by: none
Spec: ../spec.md

## Owner answers
1. Approved 2026-12-11: the dependency `@aws-sdk/client-bedrock-agentcore` (AGENTS.md rule 11). It replaces boto3 for
   the AgentCore judges.
2. Decided 2026-12-11: the drafting assistant reads Confluence HTML with `htmlparser2` (approved as a dependency,
   AGENTS.md rule 11): the same start-tag, text and end-tag callbacks as today's `html.parser` code, entities decoded,
   `script` and `style` bodies skipped. Confluence pages stay HTML (D-299).

## What to build
Port each Python test to vitest first and watch it fail, then port the code:
- `scoring.py` and `score.py` become 1 TypeScript module and CLI. `citation_hit` is deleted: the scorer imports
  `citesSource` from `live-runner.mjs`, so the rule has 1 copy.
- `builtin_judges.py` and `aws_judges.py` become 1 module on `EvaluateCommand`.
- `draft_evaluation_set.py` becomes a TypeScript CLI on `ConverseCommand`.
- Delete the Python files, `eval/tests/`, the 2 evaluation CI jobs on `python:3.14` (`eval-harness`, `eval-gate`; the
  gate becomes a Node job), and the evaluation line of the green checkpoint. The `documentation` job and the Python
  check in `scripts/toolchain-check.sh` stay: zensical is Python.
- Update every current file that names the Python evaluation: the full list, the search that finds them, and what
  stays untouched are in the plan, step 6 (it includes `eval/run_live_eval.mjs`, which prints the Python command,
  the docs, ADR-0025 and the deck).
- The plan: `.claude/plans/eval-typescript-plan.md` (steps, CLI contracts, test map, the greenfield decisions).
- A test that fails on any `.py` file under `eval/`, like `tests/no-python-ingestion.test.ts`.

## Done when
- [ ] Each of the 77 Python tests is ported, merged or covered, as the 77-row test map in this ticket's Comments
      shows (plan section 5); the 2 boto3 tests become 1 test that the scorer makes no AWS call without `--judge`.
- [ ] On the fixtures in `eval/fixtures/`, the new CLI exits 0 at the pass marks, 1 below a pass mark and 2 when
      inconclusive. The report text need not match Python's (greenfield); the docs and CI follow the new text.
- [ ] 1 copy of the citation rule; judge means are compared with pass marks unrounded (a boundary test).
- [ ] No `.py` file under `eval/`, and no evaluation step on Python in CI or the green checkpoint.
- [ ] A decision-log entry; `DEPLOYER.md` names the new commands.
- [ ] Green checkpoint: `pnpm run check` and `zensical build --strict` exit 0, with test counts recorded. Codex reviews.

## Comments
- 2026-12-11, plan review: Codex reviewed the plan, this ticket and the spec twice. Review 1 had 10 findings: 8
  applied (CI install step, unrounded judge gate, CLI contract tables, HTML text and CRLF rules, the full switch-over
  list, the test map), 2 dropped as parity-only under greenfield (golden files of the Python output, Python's random
  sequence). Review 2 had 2 findings, both applied (the sample-page test keeps decoded `<` text; the retry setting is
  5 attempts in all, tested). Review 2's verdict after those fixes: no behaviour decision is left to the builder.

