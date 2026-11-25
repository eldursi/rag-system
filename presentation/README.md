# The rag-system talk

A 28-minute conference talk for about 120 engineers (principal, senior and platform), including
people who have not met RAG yet. It has 26 slides: 25 minutes of slides, then questions until minute 28 (30 at the latest).
Every fact on a slide comes from a dated page in `docs/`, and each speaker note names that page under "Sources".

| File | What it is |
|---|---|
| [`slidev/`](slidev/README.md) | The deck. Install, present, keys, export and how to edit the notes are in its README. |
| `rag-system-talk.pdf` | The light PDF, 1 page per slide. Use it if the laptop or the network fails. |
| `rag-system-talk-dark.pdf` | The same PDF in the dark theme, for a dark room or an LED wall. |
| [`qa-prep.md`](qa-prep.md) | The 20 hardest questions with short answers, and the rehearsal plan. |

## The plan of the talk

| Slides | Part | Ends at |
|---|---|---|
| 1 | Cover | minute 0.5 |
| 2 | The problem: our docs are spread across Backstage TechDocs, GitLab and Confluence; each tool has its own search, and links between them are added by hand | minute 1.5 |
| 3-8 | What retrieval-augmented generation (RAG) is, for a newcomer: a model on its own and with RAG, how RAG works (index, then answer), embeddings as points on a map, 1 question end to end, why not fine-tuning or a long prompt, answers that link to their pages | minute 6.5 |
| 9-13 | Our design: the full architecture diagram, then the question path and the sync path on it | minute 11.5 |
| 14-16 | The sync (design 69 Shape C, deployed to dev on 2026-11-25, no run yet): the exporters, ExportAll, IngestAll | minute 14.75 |
| 17-18 | What a guardrail is, and our 2 guardrails | minute 16.75 |
| 19-22 | Considerations 1 to 4: knowledge base and loading, vector store and search, call and model, cost | minute 21 |
| 23 | What we proved in a dev account on 2026-11-18, and the honest line on answer quality | minute 22.25 |
| 24-25 | Next steps, then later | minute 25 |
| 26 | Questions | minute 28 (30 at the latest) |

Each note starts with a time mark such as `[min 12]`: the minute you should reach at the end of
that slide. Then comes "Say:" (what you say, about 2,800 words in all, about 130 words a minute)
and "Sources:" (paths and decision numbers, not spoken). If you are behind, say slides 15 and 16
in 1 sentence each.

The structure and the diagram style follow
`docs/research/rag-talks-and-aws-diagram-style-2026-11-18.md` (how AWS explains RAG to a newcomer,
and the AWS architecture-diagram style). The RAG introduction (slides 3 to 8) follows
`docs/research/rag-intro-explainers-2026-11-19.md` (8 non-AWS explainers: the diagram
shape, the order of ideas and what newcomers find hard). The opening (slides 1 to 3) follows
`docs/research/rag-internal-docs-talks-2026-11-19.md` (12 talks and write-ups by teams that built
an internal-docs assistant).

## Sources of the facts

`docs/requirements.md`, `docs/system/architecture.md`, `docs/system/failure-modes.md` (row count),
`docs/verification-2026-11-18.md`, `docs/live-proof-2026-11-18.md`,
`docs/research/managed-services-review-2026-11-18.md`, `docs/decision-log.md` (D-45 to D-141) and
`docs/diagrams/aws-architecture-2026-11-19.svg`. The RAG introduction uses `sample-corpus/runbooks/` and
`docs/verification-2026-11-18.md` (check 2.2, the live question). The sync slides (15, 16) draw design 69 Shape C (D-133), deployed to dev on 2026-11-25 and not yet run on real data. The next-phase slide quotes the draft design 57 v3
(`.scratch/architecture-review-2026-11/design-57-gitlab-group-discovery-v3.md`). It is a proposal,
not a built feature, and the slide says so. The guardrail slides use
`infra/constructs/query-api-construct.ts`; the connection slides use `ingestion/gitlab_export/` and
`ingestion/confluence_export/`.
