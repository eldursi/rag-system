# 79 — Golden-set drafting assistant (a model drafts, the owner approves)

Status: ready-for-agent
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
- [ ] The script runs on `sample-corpus/` and writes reviewable drafts with a source path per case.
- [ ] Tests: the prompt and parser are covered with a fake model (no live call in tests).
- [ ] The owner-approval step is documented in `eval/AGENTS.md`; synthetic cases never replace harvested real
      questions (`eval/general-use-gate.mjs` requires `harvested-real-queries`).
- [ ] Cost recorded from a real run (research estimate: about 4 USD one-off for 300 pages, 2 passes, Haiku 4.5).
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts.

## Notes
Outside D-142: it runs offline, not on the answer path. Risk: synthetic questions lean easy and single-page; use
them to seed and to add multi-part cases, with real questions as the base. Why not native: Bedrock evaluation jobs
and AgentCore Evaluations need a dataset with ground truth first; no AWS service writes it (research A6).

## Comments
- 2026-11-26: filed from the agentic RAG research (owner chose it).
