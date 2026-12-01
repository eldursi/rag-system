# The rag-system design review

A technical design review of Ask the Docs for software, principal and platform engineers and architects,
with no time limit. It follows one document and one question through the architecture, in 8 sections,
then asks for 4 decisions and the infrastructure for a staged pilot. 67 main slides, then an appendix
(A1-A11) shown only when asked.

| File | What it is |
|---|---|
| [`slidev/`](slidev/README.md) | The deck. Its README says how to run it, lists the slides and holds the demo checklist. |
| [`slidev/speaker-notes.md`](slidev/speaker-notes.md) | Every speaker note in order, generated from the slides. |
| [`slidev/qa-reference.md`](slidev/qa-reference.md) | Likely questions by audience, with evidence and status. |

Present from the Slidev HTML: `pnpm run dev` in `slidev/`, then `p` for the presenter view. Keep a built
copy (`pnpm run build`, folder `slidev/dist/`) and the PDF (`slidev/rag-system-slides.pdf`) on the laptop as backups.

Each speaker note has 3 parts: what you say (with short presenter cues), "If useful" (detail to expand on
when asked) and "Reference (not spoken)" (configuration, evidence, likely questions and 1 "Sources:" line).
