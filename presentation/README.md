# The rag-system talk

A 27-minute conference talk for about 120 engineers (principal, senior and platform). It has 22
slides. Every fact on a slide comes from a dated page in `docs/`, and each speaker note names that page.

| File | What it is |
|---|---|
| [`slidev/`](slidev/README.md) | The deck. Install, present, keys, export and how to edit the notes are in its README. |
| `rag-system-talk.pdf` | The light PDF, 1 page per slide. Use it if the laptop or the network fails. |
| `rag-system-talk-dark.pdf` | The same PDF in the dark theme, for a dark room or an LED wall. |
| [`qa-prep.md`](qa-prep.md) | The 12 hardest questions with short answers, and the rehearsal plan. |

## The plan of the talk

| Slides | Part | Ends at |
|---|---|---|
| 1-2 | What RAG is here, and the 6 requirements | minute 2.5 |
| 3-5 | The configuration that carries those requirements: production config, env contract, guardrails | minute 6.5 |
| 6-12 | The architecture diagram, built click by click: ask a question (7-9), keep the corpus fresh (10-11), operate and pay (12) | minute 16.5 |
| 13-18 | The schedule, then 5 trade-offs as "options considered" | minute 22.5 |
| 19-21 | Evidence, the UI, limits and next steps | minute 26 |
| 22 | Next phase (proposal), links and the open question | minute 27 |

Slides 4 and 13 say "SKIP IF BEHIND" in their notes. Each note starts with a time mark such as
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
