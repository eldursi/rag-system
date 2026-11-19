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
- If the feature crosses a hard invariant (`AGENTS.md` Rules) - e.g. per-user auth (ADR-0019), non-`.md`
  GitLab (D-11), per-team cost - the plan must call for a **new ADR first**, not smuggle the change.
- When a plan is picked up, its tickets go under `.scratch/<feature>/issues/` and the plan's
  status flips from "proposal" to "in build".

## Current plans
- `architecture-review-2026-11-plan.md` - the open rows of the 2026-11 review and the owner decisions; tickets under `.scratch/architecture-review-2026-11/issues/`.

## Earlier plans
`docs/archive/plans/` keeps 2 built plans that the decision log links: `final-improvements-plan.md` and
`sidecar-metadata-cap-plan.md`.

For retrieval and answer-quality ideas, see `docs/14_rag_quality_roadmap.md`.
