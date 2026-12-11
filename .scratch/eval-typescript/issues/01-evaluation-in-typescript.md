# 01 - The evaluation scorer, judges and drafting assistant run on TypeScript

Status: done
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
- [x] Each of the 77 Python tests is ported, merged or covered, as the 77-row test map in this ticket's Comments
      shows (plan section 5); the 2 boto3 tests become 1 test that the scorer makes no AWS call without `--judge`.
- [x] On the fixtures in `eval/fixtures/`, the new CLI exits 0 at the pass marks, 1 below a pass mark and 2 when
      inconclusive. The report text need not match Python's (greenfield); the docs and CI follow the new text.
- [x] 1 copy of the citation rule; judge means are compared with pass marks unrounded (a boundary test).
- [x] No `.py` file under `eval/`, and no evaluation step on Python in CI or the green checkpoint.
- [x] A decision-log entry; `DEPLOYER.md` names the new commands.
- [x] Green checkpoint: `pnpm run check` and `zensical build --strict` exit 0, with test counts recorded. Codex reviews.

## Comments
- 2026-12-11, plan review: Codex reviewed the plan, this ticket and the spec twice. Review 1 had 10 findings: 8
  applied (CI install step, unrounded judge gate, CLI contract tables, HTML text and CRLF rules, the full switch-over
  list, the test map), 2 dropped as parity-only under greenfield (golden files of the Python output, Python's random
  sequence). Review 2 had 2 findings, both applied (the sample-page test keeps decoded `<` text; the retry setting is
  5 attempts in all, tested). Review 2's verdict after those fixes: no behaviour decision is left to the builder.


- 2026-12-11, test map (plan section 5), written by the builder. 77 Python tests: 73 ported 1 to 1, the 2 `boto3` tests merged into 1, 2 `citation_hit` tests covered by the existing `citesSource` test.

| # | Python test | Replaced by |
|---|---|---|
| 1 | test_scoring: citation_hit suffix match is bucket-agnostic | covered by `tests/live-eval-script.test.ts` > `citesSource matches a path suffix on a path boundary...` (the scorer calls `citesSource`; `citation_hit` is deleted) |
| 2 | test_scoring: citation_hit no citations miss | eval/scoring.test.ts > citation rule > no citations misses |
| 3 | test_scoring: citation_hit stops at a path boundary | covered by the same `citesSource` test (`xa/b.md`, trailing slash, empty expectation) |
| 4 | test_scoring: score_case expected source cited passes | eval/scoring.test.ts > scoreCase > expected source cited passes |
| 5 | test_scoring: score_case expected source not cited fails | eval/scoring.test.ts > scoreCase > expected source not cited fails |
| 6 | test_scoring: score_case refusing an answerable question fails | eval/scoring.test.ts > scoreCase > refusing an answerable question fails |
| 7 | test_scoring: score_case refusal correct | eval/scoring.test.ts > scoreCase > refusal correct |
| 8 | test_scoring: score_case refusal answered fails | eval/scoring.test.ts > scoreCase > refusal answered fails |
| 9 | test_scoring: faithfulness gate faithfulness 075 fails a case that cites its source | eval/scoring.test.ts > faithfulness gate > faithfulness 0.75 fails a case that cites its source |
| 10 | test_scoring: faithfulness gate faithfulness below 075 fails | eval/scoring.test.ts > faithfulness gate > faithfulness below 0.75 fails |
| 11 | test_scoring: faithfulness gate faithfulness 1 passes | eval/scoring.test.ts > faithfulness gate > faithfulness 1 passes |
| 12 | test_scoring: faithfulness gate a missing expected source still fails at faithfulness 1 | eval/scoring.test.ts > faithfulness gate > a missing expected source still fails at faithfulness 1 |
| 13 | test_scoring: faithfulness gate the refusal label never changes the gate | eval/scoring.test.ts > faithfulness gate > the refusal label never changes the gate |
| 14 | test_scoring: faithfulness gate correctness and relevance do not gate a case | eval/scoring.test.ts > faithfulness gate > correctness and relevance do not gate a case |
| 15 | test_scoring: aggregate gates on below-bar category | eval/scoring.test.ts > aggregate > gates on a below-bar category |
| 16 | test_scoring: aggregate passes when meeting bar | eval/scoring.test.ts > aggregate > passes when meeting the bar |
| 17 | test_scoring: aggregate unbarred category reported but not gating | eval/scoring.test.ts > aggregate > an unbarred category is reported but does not gate |
| 18 | test_scoring: aggregate judge means reported per category, gate only with a judge bar | eval/scoring.test.ts > aggregate > judge means are reported per category and gate only with a judge bar |
| 19 | test_scoring: aggregate a case without a correctness score is left out of that mean | eval/scoring.test.ts > aggregate > a case without a correctness score is left out of that mean |
| 20 | test_scoring: aggregate a judge bar does not gate a category the judge never scored | eval/scoring.test.ts > aggregate > a judge bar does not gate a category the judge never scored |
| 21 | test_scoring: score_run scores citation recall and refusal per category | eval/scoring.test.ts > scoreRun > scores citation recall and refusal per category |
| 22 | test_scoring: score_run a case without an answer makes the run inconclusive | eval/scoring.test.ts > scoreRun > a case without an answer makes the run inconclusive |
| 23 | test_scoring: score_run an evaluation case missing from the observations is inconclusive | eval/scoring.test.ts > scoreRun > an evaluation case missing from the observations is inconclusive |
| 24 | test_scoring: score_run the judge scores answered cases only with the cited snippets | eval/scoring.test.ts > scoreRun > the judge scores answered cases only, with the cited snippets |
| 25 | test_scoring: score_run a faithfulness of 075 fails the case and the run | eval/scoring.test.ts > scoreRun > a faithfulness of 0.75 fails the case and the run |
| 26 | test_scoring: score_run a refusal label does not change the refusal gate | eval/scoring.test.ts > scoreRun > a refusal label does not change the refusal gate |
| 27 | test_scoring: score_run a judge failure makes the case inconclusive | eval/scoring.test.ts > scoreRun > a judge failure makes the case inconclusive |
| 28 | test_score_cli: a run at its bars passes | eval/score.test.ts > offline gate > a run at its bars passes |
| 29 | test_score_cli: a below-bar run fails and names the category | eval/score.test.ts > offline gate > a below-bar run fails and names the category |
| 30 | test_score_cli: a run with an unanswered case is inconclusive | eval/score.test.ts > offline gate > a run with an unanswered case is inconclusive, not below bar |
| 31 | test_score_cli: without the opt-in no boto3 and no client call (1 of 2) | eval/score.test.ts > offline gate > without the opt-in the scorer makes no AWS call: the judge factory is never called |
| 32 | test_score_cli: the agentcore judge without boto3 is a usage error (2 of 2) | merged into the row above: no boto3 in TypeScript, so there is no import error to test |
| 33 | test_score_cli: an unknown judge is a usage error | eval/score.test.ts > offline gate > an unknown judge is a usage error |
| 34 | test_score_cli: the old judge model flag is gone | eval/score.test.ts > offline gate > the old judge model flag is gone |
| 35 | test_score_cli: faithfulness and the refusal label are printed per case | eval/score.test.ts > agentcore judge run > faithfulness and the refusal label are printed per case |
| 36 | test_score_cli: a faithfulness of 075 fails the gate | eval/score.test.ts > agentcore judge run > a faithfulness of 0.75 fails the gate |
| 37 | test_score_cli: company set wins over the sample set | eval/score.test.ts > company set > the scorer uses the company set and pass marks when they exist |
| 38 | test_aws_judges: uses the expected fragment | eval/agentcore-judges.test.ts > referenceAnswer > uses the expected fragment |
| 39 | test_aws_judges: a case without an expectation has none | eval/agentcore-judges.test.ts > referenceAnswer > a case without an expectation has none |
| 40 | test_aws_judges: 3 spans in 1 trace and 1 session | eval/agentcore-judges.test.ts > agentcoreSpans > 3 spans in 1 trace and 1 session |
| 41 | test_aws_judges: every span uses the generic scope and names its role | eval/agentcore-judges.test.ts > agentcoreSpans > every span uses the generic scope and names its role |
| 42 | test_aws_judges: the agent span holds question and answer | eval/agentcore-judges.test.ts > agentcoreSpans > the agent span holds question and answer |
| 43 | test_aws_judges: an answer without snippets gets no passages | eval/agentcore-judges.test.ts > agentcoreSpans > an answer without snippets gets no passages |
| 44 | test_aws_judges: the passages reach the judge as a tool result | eval/agentcore-judges.test.ts > agentcoreSpans > the passages reach the judge as a tool result |
| 45 | test_aws_judges: times nest inside the agent span | eval/agentcore-judges.test.ts > agentcoreSpans > times nest inside the agent span |
| 46 | test_builtin_judges: calls the 4 built-in judges 1 per call by id | eval/agentcore-judges.test.ts > agentcoreJudge > calls the 4 built-in judges 1 per call by id |
| 47 | test_builtin_judges: returns the scores, labels and the faithfulness reason | eval/agentcore-judges.test.ts > agentcoreJudge > returns the scores, labels and the faithfulness reason |
| 48 | test_builtin_judges: correctness gets the expected answer with the spans session and trace ids | eval/agentcore-judges.test.ts > agentcoreJudge > correctness gets the expected answer with the spans session and trace ids |
| 49 | test_builtin_judges: the other judges get no reference input | eval/agentcore-judges.test.ts > agentcoreJudge > the other judges get no reference input |
| 50 | test_builtin_judges: a case without an expected answer skips correctness | eval/agentcore-judges.test.ts > agentcoreJudge > a case without an expected answer skips correctness |
| 51 | test_builtin_judges: every call uses one session and a new session per case | eval/agentcore-judges.test.ts > agentcoreJudge > every call uses one session, and a new session per case |
| 52 | test_builtin_judges: a client error is a judge error | eval/agentcore-judges.test.ts > agentcoreJudge > a client error is a judge error |
| 53 | test_builtin_judges: a result without a value is a judge error, never a zero | eval/agentcore-judges.test.ts > agentcoreJudge > a result without a value is a judge error, never a zero |
| 54 | test_builtin_judges: an empty result list is a judge error | eval/agentcore-judges.test.ts > agentcoreJudge > an empty result list is a judge error |
| 55 | test_draft_evaluation_set: ModelArnGuard accepts an eu. inference profile ARN or id | eval/draft-evaluation-set.test.ts > model ARN guard > accepts an eu. inference profile ARN or id |
| 56 | test_draft_evaluation_set: ModelArnGuard refuses anything that is not an eu. inference profile | eval/draft-evaluation-set.test.ts > model ARN guard > refuses anything that is not an eu. inference profile |
| 57 | test_draft_evaluation_set: OutputPathGuard refuses the reviewed draft and the evaluation set | eval/draft-evaluation-set.test.ts > output path guard > refuses the reviewed draft and the evaluation set |
| 58 | test_draft_evaluation_set: OutputPathGuard accepts the candidates file | eval/draft-evaluation-set.test.ts > output path guard > accepts the candidates file |
| 59 | test_draft_evaluation_set: LoadPages reads content pages with paths relative to the corpus root | eval/draft-evaluation-set.test.ts > loadPages > reads content pages with paths relative to the corpus root |
| 60 | test_draft_evaluation_set: LoadPages identifiers come from the metadata file or the front matter | eval/draft-evaluation-set.test.ts > loadPages > identifiers come from the metadata file or the front matter |
| 61 | test_draft_evaluation_set: LoadPages reads an HTML page as text under its Confluence path | eval/draft-evaluation-set.test.ts > loadPages > reads an HTML page as text under its Confluence path |
| 62 | test_draft_evaluation_set: LoadPages a GitLab page in a corpus bucket copy takes its path from its URL | eval/draft-evaluation-set.test.ts > loadPages > a GitLab page in a corpus bucket copy takes its path from its URL |
| 63 | test_draft_evaluation_set: LoadPages reads the sample Confluence pages | eval/draft-evaluation-set.test.ts > loadPages > reads the sample Confluence pages |
| 64 | test_draft_evaluation_set: Sampling the same seed gives the same pages and pairs | eval/draft-evaluation-set.test.ts > sampling > the same seed gives the same pages and pairs (own seeded generator, not Python's sequence) |
| 65 | test_draft_evaluation_set: Sampling pairs are capped by the distinct pairs that exist | eval/draft-evaluation-set.test.ts > sampling > pairs are capped by the distinct pairs that exist |
| 66 | test_draft_evaluation_set: Prompts the system prompt asks for employee phrasing, no copying and JSON only | eval/draft-evaluation-set.test.ts > prompts > the system prompt asks for employee phrasing, no copying and JSON only |
| 67 | test_draft_evaluation_set: Prompts a page prompt carries the path and text... | eval/draft-evaluation-set.test.ts > prompts > a page prompt carries the path and text, and asks for an identifier case only when one exists |
| 68 | test_draft_evaluation_set: Prompts a pair prompt needs both pages | eval/draft-evaluation-set.test.ts > prompts > a pair prompt needs both pages |
| 69 | test_draft_evaluation_set: Prompts a critique prompt names the 3 checks and the candidate | eval/draft-evaluation-set.test.ts > prompts > a critique prompt names the 3 checks and the candidate |
| 70 | test_draft_evaluation_set: ParseReply accepts bare JSON and JSON in a fence | eval/draft-evaluation-set.test.ts > parseReply > accepts bare JSON and JSON in a fence |
| 71 | test_draft_evaluation_set: ParseReply rejects malformed or wrapped replies | eval/draft-evaluation-set.test.ts > parseReply > rejects malformed or wrapped replies |
| 72 | test_draft_evaluation_set: EndToEnd writes the candidates file with keeps first and drops last | eval/draft-evaluation-set.test.ts > end to end > writes the candidates file with keeps first and drops last |
| 73 | test_draft_evaluation_set: EndToEnd drafts from an HTML page with its text, not its markup | eval/draft-evaluation-set.test.ts > end to end > drafts from an HTML page with its text, not its markup |
| 74 | test_draft_evaluation_set: EndToEnd an unparseable reply is skipped and counted with no retry | eval/draft-evaluation-set.test.ts > end to end > an unparseable reply is skipped and counted, with no retry |
| 75 | test_draft_evaluation_set: EndToEnd a candidate with missing fields counts as unparseable | eval/draft-evaluation-set.test.ts > end to end > a candidate with missing fields counts as unparseable |
| 76 | test_draft_evaluation_set: EndToEnd refuses a missing or non-eu model before any call | eval/draft-evaluation-set.test.ts > end to end > refuses a missing or non-eu model before any call |
| 77 | test_draft_evaluation_set: EndToEnd refuses to write the evaluation set before any call | eval/draft-evaluation-set.test.ts > end to end > refuses to write the evaluation set before any call |

New tests, not in the Python suite:
- `eval/scoring.test.ts`: `aggregate > compares a judge mean with its pass mark unrounded (0.5625 fails 0.563)`.
- `eval/score.test.ts`: `a missing --observations is a usage error`; `an unreadable or invalid JSON file exits 2 and names the file`; `EVAL_JUDGE turns the judge on, and --region is passed on`; `the flag wins over EVAL_JUDGE`.
- `eval/agentcore-judges.test.ts`: `sends an EvaluateCommand`.
- `eval/draft-evaluation-set.test.ts`: `loadPages > reads Markdown saved with CRLF line endings`; `htmlText` (3 tests: entities and script or style bodies, spaces at tags and before punctuation, the 10 `sample-confluence/bodies/*.html` pages); `sampling > a page cap of 0 or none means no cap`; `client > retries throttling up to 5 attempts in all, adaptive`.
- 2026-12-11, finisher: deleted `eval/*.py`, `eval/tests/` and the `__pycache__` folders; added `tests/no-python-eval.test.ts` (passes); wrote D-300; `DEPLOYER.md` "Worked when" matches the real output. `pnpm run check` exit 0: 158 test files passed, 4 skipped (162); 2248 tests passed, 19 skipped (2267). `zensical build --strict` exit 0. The live `--judge agentcore` run was not done. Codex review of the finished work is not done yet, so the last Done-when item stays open.

2026-12-11 (lead): Codex reviewed the full diff: 1 P2 (`--judge ''` disabled judging) and 3 doc nits in `docs/system/dependencies.md`, all fixed (P2 test-first). Final `pnpm run check` exit 0: 158 files passed, 4 skipped; 2249 tests passed, 19 skipped. `zensical build --strict` exit 0. Live `--judge agentcore` run not done (recorded in D-300).
