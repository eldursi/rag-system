# Spec: the evaluation code moves from Python to TypeScript

## Why

The evaluation is the only Python left in the repo's own code. Half of it is already JavaScript: the runner
(`eval/live-runner.mjs`, `eval/run_live_eval.mjs`) is JavaScript, and the scorer, the AgentCore judges and the
evaluation set drafting assistant are Python (`score.py`, `scoring.py`, `builtin_judges.py`, `aws_judges.py`,
`draft_evaluation_set.py`, with 77 tests in `eval/tests/`). The Python part costs:

- boto3 on every laptop that runs the evaluation, and 2 GitLab CI jobs (`eval-harness`, `eval-gate`) in a `python:3.14`
  image. Python itself stays: the documentation site builds with zensical, a Python tool (the `documentation` job and
  `scripts/toolchain-check.sh`);
- a second test command in the green checkpoint (`cd eval && python3 -m unittest discover -s tests -t .`);
- a rule kept in 2 copies: "does the answer cite the expected source?" is `citesSource` in `live-runner.mjs` and
  `citation_hit` in `scoring.py`, and nothing checks that they agree.

The ingestion code made the same move (ADR-0025). No decision says the evaluation must stay in Python.

## What was checked before writing this

- The AgentCore `Evaluate` call exists in the AWS SDK for JavaScript: `EvaluateCommand` in
  `@aws-sdk/client-bedrock-agentcore` 3.1189.0, with `evaluatorId` and `evaluationInput` (`sessionSpans`), the
  same request `builtin_judges.py` sends today. The package is not yet a dependency of this repo.
- The drafting assistant reads Confluence pages as text with Python's built-in `html.parser` (skip `script` and
  `style` bodies, a space at every tag). Node.js has no built-in HTML parser; the owner chose `htmlparser2`.
  Confluence pages stay HTML (D-299).

## What stays the same

- Behaviour, as the ported tests define it: the same scores and exit codes (0 at the pass marks, 1 below a pass mark,
  2 inconclusive), and the input file names the Deployer creates (`eval/company/evaluation_set.json`,
  `eval/company/pass_marks.json`). Greenfield: the report text, CLI names and the seed's page choices may change; the
  docs and CI change with them.
- The evaluation blocks nothing (D-213); the pass marks stay owner inputs (D-226).
- The 4 AgentCore built-in judges, the Faithfulness failure at 0.75 or lower, and the drafting assistant's rules
  (D-172: `eu.` model only, refuses to write `evaluation_set.json`).

## Tickets

1. `issues/01-evaluation-in-typescript.md`
