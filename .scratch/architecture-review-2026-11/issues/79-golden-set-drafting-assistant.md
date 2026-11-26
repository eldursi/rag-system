# 79 — Golden-set drafting assistant (a model drafts, the owner approves)

Status: done
Blocked by: none (building the script); running it on real pages needs the real GitLab sync (deploying agent)
Plan row: research `docs/research/agentic-rag-uses-2026-11-26.md`, B1 (rank 1); owner 2026-11-26: "file a ticket"
Spec: ../spec.md

## What to build
A script that drafts golden-set candidates for ticket 13, so the owner reviews cases instead of writing them.
1. Sample pages from the synced corpus (or `sample-corpus/` in dev).
2. Ask a model (an `eu.` profile from CDK context or env, never a model id in code; rule 2) for candidate questions,
   expected answers and the source path. Add multi-part and comparison variants (the D-142 evidence cases).
3. A second pass critiques each candidate (answerable from the cited page? 1 clear answer? not trivial?).
4. Write the drafts in the `eval/golden-set-draft.md` format, marked `draft, not approved`. Never write `eval/golden_set.json`.

## Done when
- [x] The script runs on `sample-corpus/` and writes reviewable drafts with a source path per case.
- [x] Tests: the prompt and parser are covered with a fake model (no live call in tests).
- [x] The owner-approval step is documented in `eval/AGENTS.md`; synthetic cases never replace harvested real
      questions (`eval/general-use-gate.mjs` requires `harvested-real-queries`).
- [x] Cost recorded from a real run (research estimate: about 4 USD one-off for 300 pages, 2 passes, Haiku 4.5). Real: about 0.04 USD for `sample-corpus/` (see Comments).
- [x] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts.

## Notes
Outside D-142: it runs offline, not on the answer path. Risk: synthetic questions lean easy and single-page; use
them to seed and to add multi-part cases, with real questions as the base. Why not native: Bedrock evaluation jobs
and AgentCore Evaluations need a dataset with ground truth first; no AWS service writes it (research A6).

## Comments
- 2026-11-26: filed from the agentic RAG research (owner chose it).
- 2026-11-26: built (D-172). `eval/draft_golden_set.py`, tests in `eval/tests/test_draft_golden_set.py` (fake
  Converse client), the owner-approval step in `eval/AGENTS.md`. Checked with a fake model on `sample-corpus/`;
  no live call yet. The cost box stays open: it waits for the chief of staff's dev run with the cheapest `eu.`
  Haiku profile in `DRAFT_MODEL_ARN`. Record the printed input and output tokens and the price here.
- 2026-11-26: live dev run (chief of staff). Owner chose Haiku 4.5: `DRAFT_MODEL_ARN=eu.anthropic.claude-haiku-4-5-20251001-v1:0`,
  `--corpus sample-corpus --pairs 5 --seed 0`. Result: 20 candidates (14 keep, 6 drop) from 9 pages and 5 pairs,
  0 unparseable replies, 24,399 input and 2,883 output tokens. At 1 USD per million input and 5 USD per million
  output tokens `[VERIFY]` (Anthropic models are billed through AWS Marketplace; the AmazonBedrock price list has
  no Haiku row in eu-west-1), that is about 0.04 USD. Scaled to 300 pages: about 1.3 USD, below the 4 USD
  estimate. Drafts: `../golden-set-candidates.md`. boto3 ran from a scratch venv (with `botocore[crt]` for the
  login credential provider); the system Python has no boto3.
