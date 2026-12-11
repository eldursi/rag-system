# Spec: the evaluation code moves from Python to TypeScript

## Why

The evaluation is the only Python left in the repo's own code. Half of it is already JavaScript: the runner
(`eval/live-runner.mjs`, `eval/run_live_eval.mjs`) is JavaScript, and the scorer, the AgentCore judges and the
evaluation set drafting assistant are Python (`score.py`, `scoring.py`, `builtin_judges.py`, `aws_judges.py`,
`draft_evaluation_set.py`, with 77 tests in `eval/tests/`). The Python part costs:

- a second toolchain: Python with boto3 on every laptop, and 3 GitLab CI jobs in a `python:3.14` image;
- a second test command in the green checkpoint (`cd eval && python3 -m unittest discover -s tests -t .`);
- a rule kept in 2 copies: "does the answer cite the expected source?" is `citesSource` in `live-runner.mjs` and
  `citation_hit` in `scoring.py`, and nothing checks that they agree.

The ingestion code made the same move (ADR-0025). No decision says the evaluation must stay in Python.

## What was checked before writing this

- The AgentCore `Evaluate` call exists in the AWS SDK for JavaScript: `EvaluateCommand` in
  `@aws-sdk/client-bedrock-agentcore` 3.1189.0, with `evaluatorId` and `evaluationInput` (`sessionSpans`), the
  same request `builtin_judges.py` sends today. The package is not yet a dependency of this repo.
- The drafting assistant reads Confluence pages as text with Python's built-in `html.parser` (skip `script` and
  `style` bodies, a space at every tag). Node.js has no built-in HTML parser.

## What stays the same

- Behaviour: the same inputs, scores, exit codes (0 at the pass marks, 1 below a pass mark, 2 inconclusive), report
  text and file names that `DEPLOYER.md` and the company copy use (`eval/company/evaluation_set.json`,
  `eval/company/pass_marks.json`).
- The evaluation blocks nothing (D-213); the pass marks stay owner inputs (D-226).
- The 4 AgentCore built-in judges, the Faithfulness failure at 0.75 or lower, and the drafting assistant's rules
  (D-172: `eu.` model only, refuses to write `evaluation_set.json`).

## Tickets

1. `issues/01-evaluation-in-typescript.md`
