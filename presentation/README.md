# The rag-system talk

A 28-minute conference talk for about 120 engineers (principal, senior and platform), including
people who have not met RAG yet. It has 28 slides. Every fact on a slide comes from a dated page in `docs/`, and each speaker note names that page.

| File | What it is |
|---|---|
| [`slidev/`](slidev/README.md) | The deck. Install, present, keys, export and how to edit the notes are in its README. |
| `rag-system-talk.pdf` | The light PDF, 1 page per slide. Use it if the laptop or the network fails. |
| `rag-system-talk-dark.pdf` | The same PDF in the dark theme, for a dark room or an LED wall. |
| [`qa-prep.md`](qa-prep.md) | The 19 hardest questions with short answers, and the rehearsal plan. |

## The plan of the talk

| Slides | Part | Ends at |
|---|---|---|
| 1 | Cover | minute 0.5 |
| 2-7 | What retrieval-augmented generation (RAG) is, for a newcomer: closed book and open book, index then ask, embeddings as points on a map, 1 question end to end, why not fine-tuning or a long prompt, citations and refusal | minute 6 |
| 8-12 | Our design: the full architecture diagram, then the question path and the sync path on it | minute 11 |
| 13-16 | How we connect to GitLab and Confluence (1 slide), and the sync state machine in full | minute 15 |
| 17-19 | The system prompt, and what guardrails are and which 2 we run | minute 18 |
| 20-24 | Considerations 1 to 5: knowledge base, vector store and search type, call and model, cost, sync | minute 23 |
| 25 | The evidence and the current setup (1 slide) | minute 24.5 |
| 26-28 | What comes next, then questions | minute 28 |

Each note starts with a time mark such as `[min 12]`: the minute you should reach at the end of
that slide. If you are behind, say slides 15 and 16 in 1 sentence each.

The structure and the diagram style follow
`docs/research/rag-talks-and-aws-diagram-style-2026-11-18.md` (how AWS explains RAG to a newcomer,
and the AWS architecture-diagram style). The RAG introduction (slides 2 to 7) follows
`docs/research/rag-intro-explainers-2026-11-19.md` (8 non-AWS explainers: the analogy, the diagram
shape, the order of ideas and what newcomers find hard).

Changes of 2026-11-19 (owner brief: a mixed audience, an easy RAG introduction with visuals):
- The RAG introduction grew from 3 slides (4 minutes) to 6 slides (5.5 minutes, slides 2 to 7).
- To stay at 28 minutes, the GitLab and Confluence slides became 1 slide, and the evidence and the
  current setup became 1 slide. The state machine, prompt, guardrail and consideration slides each
  give up about 30 seconds.
- "Lease" became "lock" on every slide and note (owner). The code name `LeaseLost` stays in 1 note.
- The guardrail slides and `qa-prep.md` show the D-125 settings "from the next deploy". The slide-by-slide review of the previous version is
`slide-review-2026-11-18.md`; that deck was replaced on 2026-11-18 after the owner's review.

## Sources of the facts

`docs/requirements.md`, `docs/system/architecture.md`, `docs/system/failure-modes.md` (row count),
`docs/verification-2026-11-18.md`, `docs/live-proof-2026-11-18.md`,
`docs/research/managed-services-review-2026-11-18.md`, `docs/decision-log.md` (D-45 to D-125) and
`docs/diagrams/aws-architecture-2026-11-18.svg`. The RAG introduction uses `sample-corpus/runbooks/` and
`docs/verification-2026-11-18.md` (check 2.2, the live question). The next-phase slide quotes the draft design 57 v3
(`.scratch/architecture-review-2026-11/design-57-gitlab-group-discovery-v3.md`). It is a proposal,
not a built feature, and the slide says so. The code slide quotes `src/adapters/bedrock/converse-generation.ts`; the guardrail slides use
`infra/constructs/query-api-construct.ts`; the connection slides use `ingestion/gitlab_export/` and
`ingestion/confluence_export/`.

## History

The 20-minute HTML deck of an earlier phase is archived at
`docs/archive/presentation/rag-system-overview.html` (listed in `docs/archive/index.md`). Its
presenter guide and its citation checks are in the git history of this file.
