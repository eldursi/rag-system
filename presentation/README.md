# The rag-system talk

A 36-minute talk for about 120 engineers, including people who have not met RAG yet. It teaches
RAG in 8 steps, maps them to our AWS architecture, then tells the story from demo to request:
27 main slides (33 minutes), then questions until minute 36, then backup slides for questions.

| File | What it is |
|---|---|
| [`slidev/`](slidev/README.md) | The deck. Its README says how to run it, lists the slides and holds the demo checklist. |
| [`qa-prep.md`](qa-prep.md) | The hardest questions with short answers, and the rehearsal plan. |

Present from the Slidev HTML: `pnpm run dev` in `slidev/`. Keep a built copy (`pnpm run build`,
folder `slidev/dist/`) on the laptop as the backup.

Each speaker note starts with a time mark such as `[min 12]`, the minute you should reach at the end
of that slide. Then "Say:" holds what you say, and 1 "Sources:" line names the files and doc pages
behind the facts.
