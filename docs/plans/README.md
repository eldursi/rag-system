# Plans - "proposal, not yet built" docs

Each significant feature (a backlog `S#` item in `docs/PROJECT-PLAN.md`, or anything crossing an
invariant) gets a self-contained plan doc **here, reviewed, before any code is written**. Inspired
by `project-agent`'s `*-plan.md` convention.

**Every plan doc starts with this header:**

```
# Implementation plan: <feature>

**Status:** proposal, not yet built.
**Scope:** <one paragraph - what is IN, and explicitly what is OUT>
**Depends on / touches:** <D-# decisions, ADRs, ports, constructs it will change>
**New ADR needed?** <yes + which invariant it crosses | no>
```

Then: problem statement · design (ports/adapters/constructs touched, staying inside the invariants)
· the slices to build it · what's explicitly out of scope · open questions.

**Rules**
- A plan doc changes **no source code, deploys nothing, commits nothing** except itself.
- If the feature crosses a hard invariant (`CLAUDE.md`) - e.g. per-user auth (ADR-0009), non-`.md`
  GitLab (D-11), per-team cost - the plan must call for a **new ADR first**, not smuggle the change.
- When a plan is picked up, its `S#` row in `PROJECT-PLAN.md` moves to `IN PROGRESS` and the plan's
  status flips from "proposal" to "in build".

## Current plans
- `final-improvements-plan.md` — correctness, Clean Architecture and destination-account deployment. *Scope authoritative and owner-confirmed; implementation largely BUILT and locally proven (2026-09-23), nothing deployed. Live status is `PROJECT-PLAN.md`, not this plan.*
- `post-review-remediation-plan.md` — defects found by four reviews after F1-F7. *Partly built; carries a correction notice recording eight errors the reviews found in the plan itself.*
- `multi-turn-chat-plan.md` (S1) - conversational follow-ups. *Proposal.*
- `shadcn-query-console-plan.md` (S3) - shadcn/AI-Elements query console (Vite SPA + CloudFront). *Proposal.*

For retrieval/answer-quality improvements (score-gate refusal fix, query reformulation, wide-retrieve,
hierarchical chunking, RAGAS eval), see `docs/14_rag_quality_roadmap.md`.
