# The rag-system talk

A 28-minute conference talk for about 120 engineers (principal, senior and platform), including
people who have not met RAG yet. It has 25 slides, then 8 backup slides (a divider and 7). The 25 slides take 25 minutes, then questions until minute 28 (30 at the latest).
Every fact on a slide comes from a dated page in `docs/`, and each speaker note names that page under "Sources".

| File | What it is |
|---|---|
| [`slidev/`](slidev/README.md) | The deck. Install, present, keys, export and how to edit the notes are in its README. |
| `rag-system-talk.pdf` | The light PDF, 1 page per slide. Use it if the laptop or the network fails. |
| `rag-system-talk-dark.pdf` | The same PDF in the dark theme, for a dark room or an LED wall. |
| [`qa-prep.md`](qa-prep.md) | The 22 hardest questions with short answers, and the rehearsal plan. |

## The plan of the talk

| Slides | Part | Ends at |
|---|---|---|
| 1 | Cover | minute 0.5 |
| 2 | The problem: our docs are spread across Backstage TechDocs, GitLab and Confluence; each tool has its own search, and links between them are added by hand | minute 1.75 |
| 3-7 | What retrieval-augmented generation (RAG) is, for a newcomer: a model on its own and with RAG, how RAG works (index, then answer), embeddings as points on a map, 1 question end to end, answers that link to their pages | minute 8 |
| 8-10 | Our design: the full architecture diagram, then the question path in 2 parts (the cap check, then our hybrid search in S3 Vectors, 1 Bedrock call and 2 checks) | minute 11.75 |
| 11 | Our 2 guardrails: no supporting passage, no answer (the 6 Bedrock policy types in 1 row; 0.7 is a first value) | minute 12.75 |
| 12 | An example the docs cannot answer: the live-demo refusal question as dev handled it (the reply cites no passage, so the service refuses before the grounding check; audit trace `no-evidence`; the `RefusalRate` alarm) | minute 13.5 |
| 13 | Who may read what: every indexed page is readable by every employee, the API has no sign-in in mode `none`, the `secret-header` mode is built, and the audit log | minute 14.25 |
| 14-15 | The sync (design 69 Shape C, deployed to dev on 2026-11-25; ExportAll ran once on 2026-11-26 and took the failure path, token 401; IngestAll not run yet): copy only what changed, then index and record the watermark | minute 16 |
| 16-19 | Considerations: our own Knowledge Base and exporters (we own the vector store), giving up keyword search and adopting hybrid search when S3 Vectors added it (D-180), cost in dev and production (why we count questions), and the options we ruled out | minute 20.25 |
| 20-21 | The live demo (3 questions to dev), then the same 3 questions as screenshots, only if the demo fails | minute 21.75 |
| 22 | What we proved in a dev account, and the honest line on answer quality | minute 22.5 |
| 23 | The 8 gaps, and what unblocks each | minute 23.25 |
| 24 | 3 areas to explore next | minute 24.25 |
| 25 | 3 points, 1 ask; questions on this slide | minute 25, then questions until minute 28 (30 at the latest) |
| 26-33 | Backup: a divider, then why not fine-tune, read-only tokens and listed sources, Sonnet 4.5 and Haiku 4.5, ExportAll, IngestAll, the feedback email (built, not deployed, D-167), and why there is no agent loop (D-142 as amended by D-148). Show them only when someone asks | no time mark |

Each note starts with a time mark such as `[min 12]`: the minute you should reach at the end of
that slide. Then comes "Say:" (what you say, about 3,140 words in all on the 25 main slides, about 130 words a minute)
and "Sources:" (paths and decision numbers, not spoken). If you are behind, say slides 14 and 15
in 1 sentence each.

The structure and the diagram style follow
`docs/research/rag-talks-and-aws-diagram-style-2026-11-18.md` (how AWS explains RAG to a newcomer,
and the AWS architecture-diagram style). The RAG introduction (slides 3 to 7) follows
`docs/research/rag-intro-explainers-2026-11-19.md` (8 non-AWS explainers: the diagram
shape, the order of ideas and what newcomers find hard). The opening (slides 1 and 2) follows
`docs/research/rag-internal-docs-talks-2026-11-19.md` (12 talks and write-ups by teams that built
an internal-docs assistant).

## Sources of the facts

`docs/requirements.md`, `docs/system/architecture.md`, `docs/system/failure-modes.md` (row count),
`docs/archive/verification-2026-11-18.md`, `docs/live-proof-2026-11-18.md`,
`docs/research/managed-services-review-2026-11-18.md`, `docs/decision-log.md` (D-45 to D-180), the ADRs in `docs/adr/` and
`docs/diagrams/aws-architecture-2026-11-19.svg`. The RAG introduction uses `sample-corpus/runbooks/` and
`docs/archive/verification-2026-11-18.md` (check 2.2, the live question). The sync slides (14, 15) draw design 69 Shape C (D-133), deployed to dev on 2026-11-25 and not yet run on real data; ExportAll ran once on 2026-11-26 and took the failure path (GitLab token 401; `docs/live-proof-2026-11-26.md`, section 6; D-163). The feedback-email backup slide (32) draws D-167 and `docs/RUNBOOK.md` "Feedback emails"; it is built, not deployed, and the slide says so. The agent-loop backup slide (33) draws D-142 as amended by D-148. The refusal example (12) draws 1 dev audit record of 2026-11-26 in `/rag/audit-retrieval` (quoted in its note). The access slide (13) draws ADR-0010, ADR-0019, ADR-0020 and `docs/system/data-flow-inventory.md`. The cost slide (18) shows dev and production values (`deployment/production.json`, D-147). No slide shows the draft design 57 v3
(`.scratch/architecture-review-2026-11/design-57-gitlab-group-discovery-v3.md`): only the note of slide 24
("3 areas to explore next") names it, under "If asked", as a proposal, not a built feature. The guardrail slides use
`infra/constructs/query-api-construct.ts`; the connection slides use `ingestion/gitlab_export/` and
`ingestion/confluence_export/`.
