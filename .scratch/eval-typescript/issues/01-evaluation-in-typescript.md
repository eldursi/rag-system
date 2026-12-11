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
- Delete the Python files, `eval/tests/`, the `python:3.14` CI jobs (they become steps of the Node jobs), and the
  Python line of the green checkpoint.
- Update every current page that names the Python commands: `AGENTS.md`, `eval/AGENTS.md`, `README.md`, `DEPLOYER.md`,
  `.gitlab-ci.yml`, `docs/ci-pipeline.md`, `docs/deploy-dev-from-a-laptop.md`, `docs/04_domain_model.md`, and in
  `docs/system/`: architecture, services, diagrams, functional and non-functional requirements, data-flow inventory.
  Also the comment in `infra/lambdas/eval-runner/index.ts`, and `scripts/toolchain-check.sh` if Python is only there
  for the evaluation.
- A test that fails on any `.py` file under `eval/`, like `tests/no-python-ingestion.test.ts`.

## Done when
- [ ] Every one of the 77 Python test cases has a vitest case that checks the same thing; the list of pairs is in this
      ticket's Comments.
- [ ] On the fixtures in `eval/fixtures/`, the new CLI prints the same report and exits with the same code as
      `score.py` did (recorded before the Python goes).
- [ ] 1 copy of the citation rule.
- [ ] No `.py` file under `eval/`, and no Python step in CI or the green checkpoint.
- [ ] A decision-log entry; `DEPLOYER.md` names the new commands.
- [ ] Green checkpoint: `pnpm run check` and `zensical build --strict` exit 0, with test counts recorded. Codex reviews.

## Comments
