# Defer the formal eval harness; gate MVP on a manual week-one smoke test

The docs say "accuracy leads, it does not trail". They also imply a full eval harness (an automated test rig that scores answer quality) from Phase 1. This ADR splits that claim in two:

- **Deferred to post-MVP (stretch):** the heavy eval *harness*. It has a golden set of 100–150 questions (questions with known good answers), scoring by an LLM judge (a language model that grades answers), a numeric target for each question category, and an automated CI regression gate (a check in the build pipeline that fails when quality drops). It takes weeks to build and needs ongoing upkeep. For the MVP (minimum viable product, the first usable version), this cost is not justified.
- **Kept in MVP:** a cheap **week-one smoke test**. A smoke test is a quick first check that the basics work. We send about 20 real questions to the managed service and judge the answers by eye. We do this *before* we build the API, router and cost layers on top. This is the real risk control for our bet on a service that is only days old (see ADR-0001). It costs one afternoon. We cannot defer it, because then the bet has no safety check.

The smoke test measures **two** things:

- (a) **Accuracy.** Are the answers good? We judge by eye.
- (b) **Cost.** What is the actual token bill for each agentic query at `maxAgentIteration=2`? An agentic query lets the model plan and search in several rounds. A token is a small piece of text that the model bills by. Cost is in scope because we retracted the flat-pricing assumption (see ADR-0003). The measured cost for each query feeds the router-scope decision: do we need the simple lane?

The smoke test is also a **foundation-model comparison**. We run the same 20 questions through the agentic loop on **both** a cheap (Haiku-class) model and a capable (Sonnet-class) model. We record accuracy and cost for each. Then we choose the model by evidence: the cheapest tier that clears the accuracy bar.

Trade-off we accept: the MVP ships without rigorous, automated accuracy measurement for each category. We rely on manual judgement early and add the harness later.

**Two-gate rollout (confirmed 2026-06-21; resolves Codex review #9).** The smoke test and the harness check *different things*. Do not mix them up:

- **Gate 1 - smoke test (this ADR, ticket #2).** It is the go/no-go for the **MVP build and a small pilot for an allowlisted group** (a short list of approved users). It is manual and uses about 20 questions. It answers three questions: does the core work, which foundation model do we use, and what does it cost.
- **Gate 2 - eval harness (ticket #15).** It is the **launch gate for the whole organisation**. It has a golden set sorted by category, numeric accuracy and grounding scores for each category, and a CI regression gate. (Grounding means the answer rests on the retrieved sources.)

The rule: we may **pilot** with a small allowlisted group after Gate 1. But the system **cannot go org-wide until Gate 2 passes its numeric bars**. "Accuracy is the launch gate" means Gate 2. The smoke test is explicitly *not* enough for a wide release.

---

**AMENDED 2026-07-12 (architecture rethink) - the instrument changes; the measured-gate principle survives.**
The owner rejected a *hand-curated golden set* as the launch instrument. Curated questions do not predict how useful the system is on real colleague queries. What replaces it:

- **Gate 2's instrument becomes an LLM-as-judge over real queries.** The questions are solicited or mined, not invented. The judge is calibrated against a small sample that humans labelled. Two choices are still open. They must be settled before the measured comparison binds: the source of the real queries (mining with approval, expert solicitation, or harvest during a soft launch) and the protocol for calibrating the judge.
- **Sequencing:** the ADR-0015/0016 build goes ahead now. Both retrieval adapters log the full request, the full response and the token counts from day one. Early on, we run a **manual side-by-side review** of about 30 real questions. It compares the Managed Knowledge Base path with the S3 Vectors challenger. This is the smoke pass in the spirit of Gate 1, now comparative. The judge instrument is settled in parallel and delivers the binding numbers.
- A golden set is **not dead**. It returns as the *CI regression gate* (job 2), built from real pilot and comparison queries rather than invented ones. The existing `eval/` scaffold (deterministic hit@k and refusal checks) moves down to that regression role. It must also learn to call the agentic path, which it never exercises today.


## Amendment — all-employee experimental trial (accepted 2026-09-22; not yet launched)

The owner explicitly allows an optional experimental trial for all employees through Backstage (the company's internal developer portal). The trial can start before Gate 2 is complete. For this trial, it replaces the earlier limit to a small allowlisted group. It does not mean the calibrated evaluation gate has passed. The service must be shown as experimental, with no SLA (service-level agreement, a promise of uptime). It must give answers that rest on sources, or refusals, and it must collect feedback. GitLab and Confluence text are the first corpus. Attachments and live Jira stay deferred.

The trade-off: more people see answers of uncalibrated quality. In return, we get evidence from real employee queries with only one engineer implementing. Before trial access opens, we require these items:

- manual smoke evidence from real questions;
- the correctness, security and deployment gates in the final-improvements plan;
- verified Backstage access and proxy behaviour;
- working operational pause controls.

A 28-hour freshness breach or an urgent withdrawal pauses all query paths until recovery is verified.

Gate 2 is still required before the service moves from experimental trial to an endorsed general-use release. Gate 2 means a judge calibrated against human labels over real queries, agreed thresholds for each category, and CI regressions built from harvested queries. The thresholds and the calibration protocol are a later evaluation deliverable. This amendment does not invent them. The number of employees alone no longer separates a trial from an endorsed release. The ADR-0017 legacy cutover spot check remains a separate gate.

## Amendment - 2026-11-18 - a stale index answers and warns (D-75, ticket 09)

This amendment replaces one sentence above: "A 28-hour freshness breach or urgent withdrawal pauses all query paths". Now only the operator pause (urgent withdrawal) stops answering. It stays a 503 and a fixed hard stop (owner decision). A Source Watermark (the record of when each source last synced) that is stale, unknown or unreadable no longer causes a refusal. Every answer and Refusal carries `index: { updatedAt, stale, partial }`:

- `updatedAt` is the oldest Source Watermark capture time across the configured sources. It is `null` if a source has never synced.
- `stale` is true when `updatedAt` is `null` or older than the CDK context `indexWarnAfterHours` (default 48).
- `partial` is true when any source recorded projects, spaces or documents that it could not update.

The per-source freshness alarm still pages ops before the index turns stale. The 28-hour constant and the `freshness/stale-or-unknown` error kind are deleted. The Refusal and Grounding logic does not change.

## Amendment - 2026-11-18 - what the harness is today (D-83)

The 2-gate rule above stands. The text above stays as written. Two of its statements are out of date.

- **The harness calls `/query` only.** The line "it must also learn to call the agentic path" no longer applies. Every case goes through the deployed `/query` API, so the scores describe what a user gets (D-83). The direct-Retrieve runner is deleted.
- **What exists.** The offline scorer (`eval/score.py`), an optional LLM judge (`eval/judge.py`), a CI job that proves the gate can fail (`eval-gate` in `.gitlab-ci.yml`) and an opt-in scheduled run (context `evalSchedule`, off by default). See `eval/AGENTS.md`.
- Note 2026-11-25: `eval/judge.py` no longer exists. The custom judge was removed (D-155). The AgentCore built-in judges in `eval/builtin_judges.py` replace it, opt-in with `score.py --judge agentcore`.
- **What is still open.** The owner golden set and calibrated bars (ticket 13). The values in `eval/bars.json` are placeholders. So Gate 2 has not passed.
