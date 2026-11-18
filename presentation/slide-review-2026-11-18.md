# Slide review, 2026-11-18

The owner said the titles read like riddles and the diagrams looked poor. This page lists every slide,
the old and new title, the phrases removed, the diagram verdict and the fix. Checks used: one idea per
slide, a full-sentence title that states the idea, and the 3-second glance test
(`docs/research/architecture-presentation-practices-2026-11-18.md`, sections 1.3 and 4.2, checklist rules 2, 5 and 18).
All 27 slides were screenshotted at 1920 px wide and viewed. Originals of the changed diagram files
are kept outside the repo (scratchpad `dk/ArchDiagram.orig.vue`, `dk/sync-state-machine.orig.svg`).

What is on the slides: the architecture diagram is an inline SVG (`ArchDiagram.vue`) and the state machine
is an SVG file (`sync-state-machine.svg`), so no PNG is upscaled. The AWS-icon PNG and the proposal graph in
`docs/diagrams/` are not on any slide.

| Slide | Old title | New title | Phrases removed | Diagram verdict | Fix applied |
|---|---|---|---|---|---|
| 1 | Ask the docs: cited answers from our own pages, or an honest "no" | Ask the docs: a service that answers from our own pages and cites them | "honest no"; "travels", "traded away" in the chips | none | none |
| 2 | Six requirements decide every trade-off you will see | Six requirements drive the design decisions in this talk | "decide every trade-off"; "Hard spend ceiling", "Refuse, never guess" | none | none |
| 3 | The requirements become 6 keys in 1 reviewed file | The deployer sets the requirements in 1 reviewed file | "become 6 keys" | none | none |
| 4 | Settings flow through 1 contract, so no model ID lives in code | Every setting reaches the Lambda through 1 contract file, so no model ID is in the code | "flow", "lives"; "1 list, 2 readers" | none | none |
| 5 | Two guardrails split the work: one screens the question, one checks the answer | One guardrail screens the question and masks personal data; the other checks the answer is grounded | "split the work" | none | none |
| 6 | One system, two lanes, and they meet in 2 places | The question path and the sync path share DynamoDB and the Bedrock Knowledge Base | "lanes", "meet in 2 places", "two meeting points" (callout) | Crisp inline SVG; labels 34 px in the 1612-unit box, about 36 px at 1920 wide (above 24 pt); one style | Callouts, legend ("question path", "sync path") and box label "checks + audit" reworded; dimmed parts raised from 25% to 35% opacity |
| 7 | Two cheap gates run before anything costs money | The daily cap and the operator pause are checked before any model call | "cheap gates", "front door", "one lane" | Same diagram, readable | Callouts reworded |
| 8 | Bedrock retrieves and drafts the answer in 1 call | unchanged | none (already plain) | Same diagram, readable | none |
| 9 | One gate decides: grounded answer or honest refusal | A single grounding check decides whether the user gets the answer or a refusal | "gate", "honest refusal" | Same diagram; the faint "6" badge of a finished arrow stays visible when dimmed (minor, left) | Callout "Grounding check, audit record and reply" |
| 10 | The sync copies only what changed | unchanged | "sync lane" in callout and notes; "SHA-gated" | Same diagram, readable | Callouts reworded |
| 11 | Only a clean sync run moves the watermark | The watermark, the time of the last good sync, moves only after a complete run without errors | undefined term "watermark" now defined in the title | Same diagram, readable | none |
| 12 | Every sync run walks these states, and every failure has a named exit | Every sync run goes through these states; every failure ends in a notification and a released lease | "walks", "named exit" | Was poor: the graph is 1920 x 1080 with 15 to 22 unit text, shown 690 px wide, so state names were about 15 px (under 12 pt) | The spotlight now zooms onto the phase in focus (up to 2.2x), so state names are 35 to 45 px. The frame is wider (700 px). SVG font set to Inter, SVG title reworded. Step 0 and step 7 still show the whole graph, where text stays small: see limits below |
| 13 | Two languages, each where it costs least: TypeScript for the API, Python for the exporters | We use TypeScript for the API and CDK, and Python for the exporters | "each where it costs least"; "honest cost" (note); "no bundling" | none | none |
| 14 | Three automatic stops keep it safe and cheap | Alarms notify the operator; the daily cap and the monthly budget limit what the system can spend | "stops", "safe and cheap"; "pay", "two lanes" | Same diagram, readable | Callouts reworded. Callout said 26 alarms; the test and the notes say 27, so it now says 27 |
| 15 | Resilience patterns for Bedrock, and which ones we use today | We use 5 of the 9 Bedrock resilience patterns, 1 in part, and 3 not yet | label-style title; "say it plainly" (note) | none | none |
| 16 | June: should AWS run the whole knowledge base for us? | Consideration 1: the knowledge base | month, question form; "Jun", "Jul", "never", "Kept" | none | First line states the choice; right column says Chosen or Rejected |
| 17 | July: which store should hold the vectors? | Consideration 2: the vector store | month, question form; "¢/mo", "$/h", "ops" | none | Same layout; the hybrid-search trade-off line rewritten |
| 18 | First deploy: which call and which model should write the answer? | Consideration 3: the generation call and the model | question form; "switch", "default" | none | Same layout |
| 19 | Where should the safety checks run, and how many times? | Consideration 4: guardrails | question form; "gate"; month names on the 3 cards | none | Cards labelled Design 1, 2, 3 |
| 20 | What will it cost, and what stops a runaway bill? | Consideration 5: cost | "runaway bill", "3 brakes", "$50 stop", "Missed at first" | none | "Spending limits" row; problem line states that both budgets show 0 spend |
| 21 | The corpus refreshes on 2 cron rules, not on webhooks | The sync starts from 2 scheduled rules, at 03:00 and 15:00 UTC, not from webhooks | "corpus", "cron" | none | none |
| 22 | The price of our own KB: our own exporters, run twice a day | Our own Knowledge Base means we run our own exporters, twice a day | "the price of", "Kept", "+1 route", "0" | none | Right column says Chosen or Rejected |
| 23 | The evidence: green tests, a failure catalogue, and a live deploy | The evidence: 835 passing tests, 111 catalogued failure modes and 10 of 14 live checks passed | "green", "X, Y and Z" cadence; "PASS/FAIL", "hard cap" | none | none |
| 24 | Every answer shows its sources, its age and a trace id | Every answer shows its sources, the age of the index and a trace id | "its age" | PNG screenshot of the chat UI, 940 px wide, shown at 470 px on a 980 px canvas, so about 2x: crisp | none |
| 25 | Soon: lock the endpoint, run the first real sync, read the first real bill | Next: secure the endpoint, run the first real sync and measure the first month of cost | "lock", "read the bill", "human step" | none | none |
| 26 | Later: images, more sources, and teams that opt themselves in | Later: images, more sources, and a way for teams to add their own repos | "opt themselves in", "Converse A/B", "opt-in" | none | none |
| 27 | Today it answers; next it can act: what agentic RAG opens up | Today the system answers questions; agentic RAG would let it plan and act | "opens up" | none | none |

Also changed: slide notes (gate, lane, front door, brakes, honest, "the story") and the Q&A questions 3, 4, 8 and 14
in `qa-prep.md` that used "gate", "runaway bill" and "honest refusal". The slide numbers quoted in
`qa-prep.md` (25, 27) are still right.

## Limits

- On the state-machine slide, the whole-graph views (step 0 and step 7) cannot reach 24 pt: 33 states do not fit one slide.
  Step 0 is an overview; steps 1 to 6 are zoomed and readable. Step 7 spans 2 far-apart areas and stays whole.
- The state-machine image keeps its own white panel in the dark PDF.
- The AWS-icon PNG and the proposal graph in `docs/diagrams/` were not changed because no slide uses them.
