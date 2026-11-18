# Defer the formal eval harness; gate MVP on a manual week-one smoke test

The docs say "accuracy leads, it does not trail" and imply a full eval harness from Phase 1. We are splitting that claim in two:

- **Deferred to post-MVP (stretch):** the heavy eval *harness* - a 100–150 question golden set, LLM-judge scoring, per-category numeric bars, and an automated CI regression gate. Weeks of build + ongoing upkeep; not justified for MVP.
- **Kept in MVP:** a cheap **week-one smoke test** - ~20 real questions thrown at the managed service and judged by eye, *before* building the API/router/cost layers on top. This is the actual risk control for the days-old-service bet (see ADR-0001); it costs an afternoon and cannot be deferred without leaving the bet unhedged.

The smoke test measures **two** things, not one: (a) **accuracy** - are the answers good, judged by eye; and (b) **cost** - the actual token bill per agentic query at `maxAgentIteration=2`. Cost is in scope because the flat-pricing assumption was retracted (see ADR-0003); the measured per-query cost feeds the router-scope decision (do we need the simple lane?).

It is also a **foundation-model comparison** (see ADR-0004): the same ~20 questions run through the agentic loop on **both** a cheap (Haiku-class) and a capable (Sonnet-class) FM, recording accuracy and cost for each, so the model is chosen empirically - the cheapest tier that clears the accuracy bar.

Trade-off accepted: MVP ships without rigorous, automated, per-category accuracy measurement. We rely on manual judgement early and add the harness later.

**Two-gate rollout (confirmed 2026-06-21; resolves Codex review #9):** the smoke test and the harness gate *different things* and must not be conflated:
- **Gate 1 - smoke test (this ADR, ticket #2):** go/no-go for the **MVP build and a small allowlisted pilot**. Manual, ~20 questions. Does the core work; which FM; what cost.
- **Gate 2 - eval harness (ticket #15):** the **org-wide launch gate** - categorised golden set, numeric per-category accuracy + grounding, CI regression gate.

Rule: we may **pilot** to a small allowlisted group on Gate 1, but the system **cannot go org-wide until Gate 2 passes numeric bars**. "Accuracy is the launch gate" refers to Gate 2; the smoke test is explicitly *not* sufficient for wide release.

---

**AMENDED 2026-07-12 (architecture rethink) - the instrument changes; the measured-gate principle survives.**
The owner rejected a *hand-curated golden set* as the launch instrument: curated questions don't predict usefulness on real colleague queries. What replaces it:
- **Gate 2's instrument becomes an LLM-as-judge over real queries** (solicited/mined rather than invented), with the judge calibrated against a small human-labeled sample. Two branches remain **open and must close before the measured comparison binds**: the real-query source (mining approval / expert solicitation / soft-launch harvest) and the judge-calibration protocol.
- **Sequencing:** the ADR-0015/0016 build proceeds now, with both retrieval adapters logging full request/response + token counts from day one; a ~30-real-question **manual side-by-side review** of the Managed Knowledge Base path vs the S3 Vectors challenger runs early as the smoke pass (Gate-1 spirit, now comparative); the judge instrument is settled in parallel and delivers the binding numbers.
- A golden set is **not dead** - it returns as the *CI regression gate* (job 2), harvested from real pilot/comparison queries rather than invented. The existing `eval/` scaffold (deterministic hit@k + refusal) is demoted to that regression role; note it must also learn to call the agentic path, which it currently never exercises.


## Amendment — all-employee experimental trial (accepted 2026-09-22; not yet launched)

The owner explicitly permits an optional experimental trial open to all employees through Backstage before Gate 2 is complete. This supersedes the small-allowlisted-group restriction for this trial; it does not represent passing the calibrated evaluation gate. The service must be presented as experimental, with no SLA, source-grounded answers/refusals and feedback collection. GitLab and Confluence text are the initial corpus; attachments and live Jira remain deferred.

The trade-off is broader exposure to uncalibrated answer quality in exchange for real employee-query evidence with one implementing engineer. Before trial access opens, require manual real-question smoke evidence, the correctness/security/deployment gates in the final-improvements plan, verified Backstage access and proxy behavior, and working operational pause controls. A 28-hour freshness breach or urgent withdrawal pauses all query paths until recovery is verified.

Gate 2 remains required before promoting the service from experimental trial to an endorsed general-use release: a judge calibrated against human labels over real queries, agreed category thresholds and harvested CI regressions. Its thresholds and calibration protocol are a subsequent evaluation deliverable, not invented by this amendment. Employee audience size alone no longer distinguishes trial from endorsed release. The ADR-0017 legacy cutover spot check remains a separate gate.

## Amendment - 2026-11-18 - a stale index answers and warns (D-75, ticket 09)

The sentence above, "A 28-hour freshness breach or urgent withdrawal pauses all query paths", is replaced. Only the operator pause (urgent withdrawal) stops answering. It stays a 503 and a fixed hard stop (owner decision). A stale, unknown or unreadable Source Watermark no longer refuses. Every answer and Refusal carries `index: { updatedAt, stale, partial }`:

- `updatedAt` is the oldest Source Watermark capture time across the configured sources, or `null` if a source has never synced.
- `stale` is true when `updatedAt` is `null` or older than the CDK context `indexWarnAfterHours` (default 48).
- `partial` is true when any source recorded projects, spaces or documents it could not update.

The per-source freshness alarm still pages ops before the index turns stale. The 28-hour constant and the `freshness/stale-or-unknown` error kind are deleted. Refusal and Grounding logic do not change.
