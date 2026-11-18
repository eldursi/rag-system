# Archive

> **Archived 2026-11-18.** These files are history. Each one describes the system as it was on its
> date. Current facts: `AGENTS.md`, `docs/decision-log.md`, `docs/system/`.

The files below keep their original wording. Tests skip this folder (`HISTORICAL` in
`tests/support/live-docs.ts`; the exclude list in `tests/toolchain-pnpm.test.ts`). See D-80.

## Handoffs, boards and logs

| File | Date | Why it is history |
|---|---|---|
| [HANDOFF.md](HANDOFF.md) | 2026-06-23 | Snapshot of the first deploy of the legacy `RagStack`. |
| [NEXT_AGENT_HANDOFF.md](NEXT_AGENT_HANDOFF.md) | 2026-09-28 | Branch handoff; still says `npm install`; later decisions replaced it. |
| [PROJECT-PLAN.md](PROJECT-PLAN.md) | 2026-09-24 | Progress board that stops before D-45; tickets in `.scratch/` and the decision log replace it. |
| [review-log.md](review-log.md) | 2026-09-27 | Verbatim review rows, 2026-09-25 to 2026-09-27. |
| [STEP0_CONSOLE_GATE.md](STEP0_CONSOLE_GATE.md) | July 2026 | Evidence from the July 2026 live gate checks. |

## Plans and build designs

| File | Date | Why it is history |
|---|---|---|
| [03_build_plan.md](03_build_plan.md) | 2026-07-16 | Superseded by ADR-0017 and doc 10. |
| [08_tickets.md](08_tickets.md) | 2026-06-23 | Ticket list for the first build. |
| [09_implementation_action_plan.md](09_implementation_action_plan.md) | mid 2026 | Plan for work that is now built; names Jira and one `RagStack`. |
| [10_next_phase_vertical_slices.md](10_next_phase_vertical_slices.md) | 2026-07-14 | "Next phase" plan; the slices are built. |
| [11_s3_vectors_build_design.md](11_s3_vectors_build_design.md) | 2026-07-14 | Part-by-part design for the S3 Vectors slices, now built. |
| [plans/features-today.md](plans/features-today.md) | 2026-07 | Status list with a dev URL and an IP allowlist (removed, D-48). |
| [plans/final-improvements-plan.md](plans/final-improvements-plan.md) | 2026-09-23 | Scope plan; its slices are built. |
| [plans/frontend-chat-architecture-plan.md](plans/frontend-chat-architecture-plan.md) | 2026-07-29 | Chat frontend plan; built and hosted. |
| [plans/multi-turn-chat-plan.md](plans/multi-turn-chat-plan.md) | 2026-09 | Unbuilt proposal, blocked by a 2026-09-23 finding. |
| [plans/post-review-remediation-plan.md](plans/post-review-remediation-plan.md) | 2026-09 | Phase 0 built; the rest is a stale proposal. |
| [plans/shadcn-query-console-plan.md](plans/shadcn-query-console-plan.md) | 2026-09 | Unbuilt proposal. |
| [plans/sidecar-metadata-cap-plan.md](plans/sidecar-metadata-cap-plan.md) | 2026-09 | Option A built (D-44); option B is a record of the choice. |

## Reviews and one-off prompts

| File | Date | Why it is history |
|---|---|---|
| [15_production_readiness.md](15_production_readiness.md) | before D-26 | Its own banner says it predates D-26; do not read a go/no-go off it. |
| [16_aws_architecture_review.md](16_aws_architecture_review.md) | mid 2026 | Point-in-time review that treats the IP allowlist and BDA as live. |
| [CLAUDE_CRITICAL_REVIEW_PROMPT.md](CLAUDE_CRITICAL_REVIEW_PROMPT.md) | mid 2026 | One-off review prompt. |
| [07_architecture_review_2026_07_12.html](07_architecture_review_2026_07_12.html) | 2026-07-12 | Single-page review; predates ADR-0017. |
| [architecture-review-2026-07-12/index.html](architecture-review-2026-07-12/index.html) | 2026-07-12 | Visual review (7 pages: index, current, options, planes, sources, target, technology). |
