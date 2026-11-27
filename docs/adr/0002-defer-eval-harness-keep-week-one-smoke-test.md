# ADR-0002 - An experimental trial before measured quality bars; general use after them

- **Status:** superseded in part. The week-one smoke test and its model comparison are no longer the plan. The
  2-stage release rule and the freshness rule still hold.

## Rule today

**Stage 1: experimental trial.** The owner allows a trial for all employees through Backstage before any measured
quality bar passes. The trial must:

- show the service as experimental, with no SLA (service-level agreement);
- give answers that rest on sources, or refusals;
- collect feedback.

Before trial access opens, the deployer must have: answers to real questions checked by hand, verified Backstage
access and proxy behaviour, and a working operator pause.

**Stage 2: endorsed general use.** The service leaves the trial only after Gate 2 passes. Gate 2 is:

- a judge calibrated against human labels, over real employee questions (not invented ones);
- agreed bars for each question category;
- regression cases built from harvested real questions.

The owner sets the bars and the calibration method (ticket 13). Gate 2 is a written rule. No code enforces it
today: the general-use gate code was deleted ([D-184](../decision-log.md#d-184)).

**The eval harness today** (`eval/AGENTS.md`):

- Every case goes through the deployed `/query`, so the scores describe what a user gets.
- `eval/score.py` scores citation recall and refusal correctness. The AgentCore built-in judges are opt-in
  (`--judge agentcore`).
- The values in `eval/bars.json` are placeholders. So the harness is a regression signal, not a release gate.

**Freshness during the trial.** Only the operator pause stops answers: it returns 503. A stale, unknown or
unreadable Source Watermark (the record of when a source last synced) does not refuse. Every answer and refusal
carries `index: { updatedAt, stale, partial }`:

- `updatedAt`: the oldest Source Watermark across the sources, or `null` if a source never synced.
- `stale`: true when `updatedAt` is `null` or older than context `indexWarnAfterHours` (default 48).
- `partial`: true when a source recorded items it could not update.

## What no longer holds

- The week-one smoke test of about 20 questions on the Managed Knowledge Base. That engine is deleted.
- The agentic cost measurement at `maxAgentIteration=2`. No answer path runs an agentic loop (D-142).
- The Haiku-against-Sonnet comparison as the way to pick the model. The model is configuration (AGENTS.md rule 2).
- The pilot for an allowlisted group. The all-employee trial replaced it.

## History

- 2026-06-21: 2 gates: a manual smoke test for a pilot, an eval harness for org-wide launch (D-19).
- 2026-07-12: the owner rejected a hand-curated golden set as the launch instrument; Gate 2 became a calibrated
  judge over real questions.
- 2026-09-22: the all-employee experimental trial was allowed before Gate 2.
- 2026-11-18: a stale index answers and warns; the 28-hour pause was deleted (D-75). The harness calls only
  `/query` (D-83).
- 2026-11-25: the custom judge `eval/judge.py` was removed; AgentCore built-in judges replace it (D-155).
- 2026-11-27: the general-use gate code was deleted ([D-184](../decision-log.md#d-184)). The eval README was
  merged (D-185).
