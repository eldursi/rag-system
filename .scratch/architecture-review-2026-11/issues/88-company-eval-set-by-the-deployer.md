# 88 — The deployer builds the evaluation set from the company corpus, with the owner

Status: ready-for-agent
Blocked by: none
Plan row: R13 (replaces ticket 13; owner decision D-214, 2026-11-30)
Spec: ../spec.md

## Problem
The owner decided (D-214): the evaluation set over the real corpus is made by the **deployer** on the company
laptop. The deployer drafts questions from the company corpus, asks the owner to approve each one, and saves
the set in the company GitLab copy of this repo. The sample cases in `eval/golden_set.json` stay for this repo.
Today the repo cannot support that:
- `tests/golden-set-corpus.test.ts` requires every case in `eval/golden_set.json` to hit `sample-corpus/`, so a
  company set in that file fails the company CI.
- `eval/run_live_eval.mjs` reads only `eval/golden_set.json` (no path option; `score.py` has `--golden`).
- `eval/draft_golden_set.py` reads only `*.md`. Confluence pages are stored as rendered HTML (D-126), so it
  cannot draft from Confluence.
- `DEPLOYER.md` has no evaluation step, and its rules let the deployer change only `deployment/production.json`
  and CI variables (also `AGENTS.md`, "Two roles", and `DEPLOYER.md` sections 3 and 8).

## Approach
- 1 fixed path for the company set, for example `eval/company/golden_set.json` and `eval/company/bars.json`.
  The live runner reads it when it exists (or by env `EVAL_GOLDEN`); `score.py` the same. The sample-corpus test
  keeps checking only `eval/golden_set.json`. A test checks the company file's shape only when it exists.
- The drafting script also reads the HTML pages of a local copy of the Corpus bucket
  (`aws s3 sync s3://<corpus bucket>/<prefixes> ./company-corpus`), with the page text, not the markup.
- `DEPLOYER.md`: a new check in section 5, after a sync completed: draft, owner approves each case, save,
  run the live eval, report the scores. Section 2 tells the owner this comes later. Sections 3 and 8 and
  `AGENTS.md` "Two roles" add the 2 company eval files to what the deployer may change.
- The scores measure quality; they block nothing (D-213).

## Owner notes carried over from ticket 13
- Each expected answer (`expectAnswerContains`) must name every fact that must be right: names, numbers, flags.
  A loose expected answer let a wrong flag name pass in fault test A1.
- Faithfulness fails a case at 0.75 or lower (`FAITHFULNESS_FAILS_AT`, `eval/scoring.py`). Set the other bars
  from the first measured run.
- Calibration idea (ticket 73): about 30 hand labels against the judge, and a sealed holdout.
- Cases m6 and m7 in `../golden-set-draft.md` test multi-part questions: the evidence D-142 needs before any agentic loop.
- Synthetic cases seed the set; real employee questions from `/feedback` replace them over time. The owner
  must still agree how long harvested feedback is kept.

## Done when
- [ ] A company set at the new path passes the full green checkpoint while `eval/golden_set.json` keeps its sample cases.
- [ ] `run_live_eval.mjs` and `score.py` use the company set when it exists; a test proves it.
- [ ] `draft_golden_set.py` drafts from an HTML page; a test with a fake client proves it.
- [ ] `DEPLOYER.md` and `AGENTS.md` describe the deployer step and the 2 files; `eval/AGENTS.md` names the company path.
- [ ] A `docs/decision-log.md` entry; `mkdocs build --strict` exits 0.

## Comments
