# Plans - "proposal, not yet built" docs

Each significant feature (a backlog item, or anything crossing an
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
- If the feature crosses a hard invariant (`AGENTS.md` Rules) - e.g. per-user auth (ADR-0009), non-`.md`
  GitLab (D-11), per-team cost - the plan must call for a **new ADR first**, not smuggle the change.
- When a plan is picked up, its tickets go under `.scratch/<feature>/issues/` and the plan's
  status flips from "proposal" to "in build".

## Current plans
- `architecture-review-2026-11-plan.md` - the 2026-11 review: rows R1-R25, owner decisions, one ticket per row under `.scratch/architecture-review-2026-11/`.

## Archived plans (2026-11-18, D-80)
The earlier plans are history and live in `docs/archive/plans/`: `final-improvements-plan.md`,
`post-review-remediation-plan.md`, `frontend-chat-architecture-plan.md`, `multi-turn-chat-plan.md` (unbuilt),
`shadcn-query-console-plan.md` (unbuilt), `sidecar-metadata-cap-plan.md`, `features-today.md`.
See [the archive index](../archive/index.md).

For retrieval/answer-quality improvements (score-gate refusal fix, query reformulation, wide-retrieve,
hierarchical chunking, RAGAS eval), see `docs/14_rag_quality_roadmap.md`.
