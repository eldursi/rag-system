# The rag-system talk

A 29-minute conference talk for about 120 engineers (principal, senior and platform). It has 27
slides. Every fact on a slide comes from a dated page in `docs/`, and each speaker note names that page.

| File | What it is |
|---|---|
| [`slidev/`](slidev/README.md) | The deck. Install, present, keys, export and how to edit the notes are in its README. |
| `rag-system-talk.pdf` | The light PDF, 1 page per slide. Use it if the laptop or the network fails. |
| `rag-system-talk-dark.pdf` | The same PDF in the dark theme, for a dark room or an LED wall. |
| [`qa-prep.md`](qa-prep.md) | The 13 hardest questions with short answers, and the rehearsal plan. |

## The plan of the talk

| Slides | Part | Ends at |
|---|---|---|
| 1-2 | What the service does, and the 6 requirements | minute 2.5 |
| 3-5 | The configuration that carries those requirements: production config, env contract, guardrails | minute 5 |
| 6-11 | The architecture diagram, built click by click: the question path (6-9) and the sync path (10-11) | minute 11 |
| 12-15 | The sync state machine (12), the 2 languages (13), alarms and spending limits (14), resilience patterns (15) | minute 17 |
| 16-20 | Considerations 1 to 5: the knowledge base, the vector store, the generation call and model, guardrails, cost | minute 22 |
| 21-22 | The sync schedule, and our own exporters | minute 23.5 |
| 23-24 | The evidence, and the chat UI | minute 26 |
| 25-27 | Next steps, later steps, agentic RAG and the open question | minute 29 |

Slides 4 and 21 say "SKIP IF BEHIND" in their notes. Each note starts with a time mark such as
`[min 12.5]`: the minute you should reach at the end of that slide.

## Sources of the facts

`docs/requirements.md`, `docs/system/architecture.md`, `docs/system/failure-modes.md` (row count),
`docs/verification-2026-11-18.md`, `docs/live-proof-2026-11-18.md`,
`docs/research/managed-services-review-2026-11-18.md`, `docs/decision-log.md` (D-45 to D-112) and
`docs/diagrams/aws-architecture-2026-11-18.svg`. The next-phase slide quotes the draft design 57 v3
(`.scratch/architecture-review-2026-11/design-57-gitlab-group-discovery-v3.md`). It is a proposal,
not a built feature, and the slide says so. The 3 code slides quote `deployment/production.json`,
`contracts/query-lambda-env.contract.json`, `infra/constructs/query-api-construct.ts` and
`infra/constructs/sync-workflow-construct.ts`.

## History

The 20-minute HTML deck of an earlier phase is archived at
`docs/archive/presentation/rag-system-overview.html` (listed in `docs/archive/index.md`). Its
presenter guide and its citation checks are in the git history of this file.
