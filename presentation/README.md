# The rag-system talk

A 28-minute conference talk for about 120 engineers (principal, senior and platform), including
people who have not met RAG yet. It has 27 slides. Every fact on a slide comes from a dated page in `docs/`, and each speaker note names that page.

| File | What it is |
|---|---|
| [`slidev/`](slidev/README.md) | The deck. Install, present, keys, export and how to edit the notes are in its README. |
| `rag-system-talk.pdf` | The light PDF, 1 page per slide. Use it if the laptop or the network fails. |
| `rag-system-talk-dark.pdf` | The same PDF in the dark theme, for a dark room or an LED wall. |
| [`qa-prep.md`](qa-prep.md) | The 18 hardest questions with short answers, and the rehearsal plan. |

## The plan of the talk

| Slides | Part | Ends at |
|---|---|---|
| 1-4 | What retrieval-augmented generation (RAG) is, for a newcomer | minute 4 |
| 5-9 | Our design: the full architecture diagram, then the question path and the sync path on it | minute 10 |
| 10-14 | How we connect to GitLab and Confluence, and the sync state machine in full | minute 15.5 |
| 15-17 | The system prompt, and what guardrails are and which 2 we run | minute 18.5 |
| 18-22 | Considerations 1 to 5: knowledge base, vector store and search type, call and model, cost, sync | minute 23.5 |
| 23-24 | The evidence, and the current setup | minute 25.5 |
| 25-27 | What comes next, then questions | minute 28 |

Each note starts with a time mark such as `[min 12]`: the minute you should reach at the end of
that slide. If you are behind, say slides 13 and 14 in 1 sentence each.

The structure and the diagram style follow
`docs/research/rag-talks-and-aws-diagram-style-2026-11-18.md` (how AWS explains RAG to a newcomer,
and the AWS architecture-diagram style). The slide-by-slide review of the previous version is
`slide-review-2026-11-18.md`; that deck was replaced on 2026-11-18 after the owner's review.

## Sources of the facts

`docs/requirements.md`, `docs/system/architecture.md`, `docs/system/failure-modes.md` (row count),
`docs/verification-2026-11-18.md`, `docs/live-proof-2026-11-18.md`,
`docs/research/managed-services-review-2026-11-18.md`, `docs/decision-log.md` (D-45 to D-112) and
`docs/diagrams/aws-architecture-2026-11-18.svg`. The next-phase slide quotes the draft design 57 v3
(`.scratch/architecture-review-2026-11/design-57-gitlab-group-discovery-v3.md`). It is a proposal,
not a built feature, and the slide says so. The code slide quotes `src/adapters/bedrock/converse-generation.ts`; the guardrail slides use
`infra/constructs/query-api-construct.ts`; the connection slides use `ingestion/gitlab_export/` and
`ingestion/confluence_export/`.

## History

The 20-minute HTML deck of an earlier phase is archived at
`docs/archive/presentation/rag-system-overview.html` (listed in `docs/archive/index.md`). Its
presenter guide and its citation checks are in the git history of this file.
