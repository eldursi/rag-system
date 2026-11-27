# Q&A preparation and rehearsal plan

For the 25-30 minute talk to about 120 engineers (2026-11-19). The 22 questions a principal or
platform engineer, or someone new to RAG, is most likely to ask, each with a short answer and the
page that backs it.
Read the page before the talk; quote its numbers, not these.

## The 22 hardest questions

1. **Where does our data go? Is it really in the EU?**
   Every stack is in eu-west-1 and the vectors sit in an S3 Vectors bucket there. Model calls use
   the `eu.` inference profile. A live check on 2026-11-26 shows that the `eu.` profiles route only
   to 6 EU Regions: eu-north-1, eu-west-3, eu-south-1, eu-south-2, eu-west-1 and eu-central-1. The
   query role may call models only in those 6 (D-164). The deploy check in `infra/model-residency.ts`
   allows 8 European Regions; London and Zurich are on that list, but no `eu.` profile routes there.
   Why EU only: the owner's rule, our data stays in the EU (D-45). Bedrock does not log prompts unless
   we turn on invocation logging (context `invocationLogging=on`, D-153); it is off in dev.
   Backing: `docs/system/data-flow-inventory.md`, D-45, D-56, D-153, D-164.

2. **Why is there no per-user authorisation?**
   The corpus rule replaces it: only sources a source owner has attested as readable by every
   employee are indexed (ADR-0010). The API is reached through Backstage's backend plugin, and the
   shared-secret mode (`secret-header`, ADR-0020) is built. The repository default is mode `none`,
   and `deployment/production.json` sets no `apiProtection`, so production stays in mode `none` until
   the owner decides (DEPLOYER.md, owner question 1). In mode `none` anyone who learns the URL can read
   the corpus (ADR-0019). Every answer writes an audit record first (question text and IP, 1 month);
   no audit record, no answer. Restricted content is a new architecture, not a setting.
   Backing: deck slide 13; ADR-0010, ADR-0019, ADR-0020, `docs/system/data-flow-inventory.md`, `docs/owner-checklist.md` row 2.1.

3. **How do you stop hallucinations?**
   Every answer passes one grounding check: guardrail 2 checks the answer against the retrieved
   passages and the question, and anything below the threshold becomes a refusal with no
   citations. Guardrail 1 blocks prompt attacks on the way in and masks PII on the way out
   (the numbering of deck slide 11). The audit record keeps the trace, so a wrong answer is traceable.
   Backing: `docs/system/architecture.md` (AnswerPolicy), D-49, D-99, D-108.

4. **What does a question cost, and what limits the spending?**
   About 1 cent per question on Haiku 4.5 (about 0.011 USD, D-147). Dev caps at 40 a day (the code default, D-177), about
   10 USD a month. Production caps at 125 a day with a 263 USD monthly budget: about 31 USD a month
   expected, 43 USD at the cap every day (D-147). We count questions because AWS Budgets data comes
   8 to 12 hours late (ADR-0007). A DynamoDB counter stops the day at the daily cap (429), a monthly
   budget trips a breaker that turns answering off, and Cost Anomaly Detection emails on a spike.
   The Backstage backend also limits each user to 1 question in flight and 10 a minute, and the
   whole service to 18 in flight (D-139). The cap check is 1 strongly consistent read plus 1 conditional write (D-138).
   Backing: deck slide 18; `deployment/production.json`; D-147; ADR-0007; `docs/aws-best-practices-2026-11-18.md` (Cost), D-84, `docs/requirements.md` NFR rows.

5. **What happens when GitLab or Confluence is down?**
   The sync runs twice a day; a failed source releases its lock, keeps the last good watermark, and
   the other source still runs. Answers keep coming from the last index, marked `index.stale`
   after 48 hours. `index.partial` shows only when the last committed source record says partial,
   and an alarm emails the `OpsAlerts` topic (no pager, no on-call). Nothing is deleted on a failure.
   In the new sync (design 69 Shape C, deck backup slides ExportAll and IngestAll; deployed to dev on 2026-11-25, no run on real pages yet; the ExportAll failure path ran once on 2026-11-26 on the 401 token, released the lock, sent the email and left the source stale, D-163), a batch that
   times out is marked incomplete and the later batches still run (D-136). Any other failure stops only
   its own source. The next run resumes from the last checkpoint (saved every 200 documents). If IngestAll cannot tell what a
   Knowledge Base job did, it alerts and keeps the lock until it expires (D-134).
   Backing: `docs/system/failure-modes.md` D1-D3, D-98, D-74, D-75; design 69 v5, section 6; D-133, D-134, D-136.

6. **Why not fine-tune a model or just use a huge context window?**
   The index refreshes twice a day (D-137), so a fine-tuned model is stale the day it ships, and it cannot
   cite. We have not measured the size or cost of all pages in 1 prompt. It would be much larger than
   retrieved context, and it still cannot say which page an answer came from. Retrieval with citations is a design that can cite and refuse.
   Backing: `docs/requirements.md` FR rows on citations and refusal; the deck's trade-off slide.

7. **Why S3 Vectors, and not a Managed KB, OpenSearch or pgvector?**
   The owner wants the vector store to be our own S3 vector bucket. A Managed Knowledge Base keeps its
   own store, "managed completely by Bedrock", so it cannot meet that (D-149). Owning the store gives
   control: a visible index, semantic chunking, Titan embeddings that run in eu-west-1, and since
   2026-11-26 hybrid search through our own `QueryVectors` call (D-180). Cost is a minor reason at
   25 users: a Managed KB would add a few USD a month. We started in June on a Managed KB; it also has
   no GitLab connector. Against the other stores, S3 Vectors has no cluster and costs cents a month at
   this size, while OpenSearch Serverless bills by the hour even when idle and Aurora pgvector adds a
   cost floor and a database to run. Until 2026-11-26 the price was semantic-only search; S3 Vectors
   added hybrid search on 16 Nov, and it is our default since 26 Nov (D-180, Q13). The price now is our
   own exporters and our own search call; the index mode is ENHANCED, verified live.
   Backing: deck slides 16 and 17; ADR-0015, ADR-0017 (amendments of 2026-11-25), D-52, D-149;
   `docs/research/why-not-native-aws-2026-11-25.md`.

8. **Why write your own exporters instead of the native connectors?**
   AWS stopped allowing new Confluence and web-crawler connectors on this Knowledge Base type on
   2026-09-30, and GitLab has no connector at all. The exporters are one engine with one adapter
   per source: change-only sync with a SHA check, tombstones for deleted pages, and the
   `deprecated` label rule, none of which a connector offers.
   Backing: `docs/archive/research/managed-services-review-2026-11-18.md`, D-50, D-77, D-101.

9. **How does a withdrawn page disappear from answers?**
   A deleted page is tombstoned at the next sync (at most 15 hours: the longest gap between the 03:00 and 12:00 UTC runs, D-137); a page labelled `deprecated`
   in Confluence is re-read and hidden by the retrieval filter; a quarantined newer version marks
   the old one deprecated. For an urgent case the runbook's pause returns 503 to every question
   until the operator resumes.
   Backing: `docs/RUNBOOK.md` (withdrawal), D-101, `docs/system/failure-modes.md` section D4.

10. **What is not proven yet?**
    A full sync against a real company GitLab project and Confluence space (the dev GitLab token
    gets HTTP 401, and no Confluence space is set; so the exact-lookup table has 0 rows and the index
    watermark is still 2026-11-18, `stale: true`; live, 2026-11-26). Dev does hold 21 sample pages:
    11 GitLab pages, indexed with semantic chunking (ingestion job 2026-11-25 17:35 UTC: 11 scanned, 11 new, 0 failed),
    and 10 hand-written Confluence pages loaded by hand (D-179: 10 indexed, 0 failed; Bedrock keeps tables
    and loses the indentation of code),
    and an upload test indexed, found (score 0.835) and deleted a new page (live, 2026-11-26). Also not proven: the GitLab CI pipeline's first run and the secret-header mode in a deployed account.
    The 48-hour stale warning was seen live: `index.stale:true` on the answers and the stale-index banner in the UI (2026-11-26). Follow-up questions are built and tested but not run on a deployed
    account in the company setup. Deploy 11 (2026-11-19, dev, mode `none`) showed follow-ups and the stale-session restart work on the old Bedrock session. Since D-180 the turns live in our own DynamoDB table for 24 hours; a live follow-up on it is not recorded `[VERIFY]`. Answer quality is judged only on sample pages (D-180), not on approved company answers.
    Tagged spend is not proven either: the `project` cost tag became active in dev only on 2026-11-25
    (before that both budgets read 0), and spend under it is not yet checked. The company account still needs the tag activated.
    Backing: `docs/archive/verification-2026-11-18.md` "Not proven and why"; `docs/live-proof-2026-11-26.md`; tickets 63 and 02; deck slides 22 and 23 ("Proven live in dev", "8 gaps, and what unblocks each").

11. **What comes next?**
    Soon: run the new sync on real data (design 69 Shape C, deployed to dev on 2026-11-25), an owner decision on the secret-header mode for production (built, D-95 and ADR-0020; per-user
    access would need a new design), the first real sync of company GitLab and Confluence, and the
    first month of real cost under the active cost tag (dev since 2026-11-25; the company account is still to do). Later: images and architecture diagrams (a research
    spike first, ticket 62), attachments (capture deleted, D-71), Lucid diagrams (not researched yet), Jira and other sources (Jira was
    removed by D-47 and returns only with per-user access), team opt-in by `catalog-info.yaml`
    (design 57 v3, a proposal). The Converse path is decided: it is the default since 2026-11-26 (D-180). The MCP server is decided: AgentCore Gateway with an API Gateway stage target on `POST /query`, first clients Cursor and Kiro; not built, not MVP (D-162, 2026-11-26).
    Backing: deck slides 23 and 24 ("8 gaps", "3 areas to explore next"); tickets 57, 62, 63, 21; D-47, D-95, D-162.

12. **How does my team get its docs in?**
    Today: the source owner attests the repo or space is readable by every employee, and the
    deployer adds the project path or space key to the settings; the next sync indexes it. The lists
    ship inside the deploy package as JSON files, because 960 project paths (about 47 KB) do not fit
    the 4 KB limit on Lambda environment variables (D-121).
    Next phase: one annotation line in the repo's `catalog-info.yaml`.
    Backing: ADR-0010, `DEPLOYER.md` section 3, design 57 v3.

13. **Do you have hybrid search?**
    Yes, since 2026-11-26. Hybrid search runs a keyword search and a vector search together. Until then
    we had vector search only: in July S3 Vectors searched by meaning only, and the stores with hybrid
    search cost more or needed a cluster. On 16 Nov 2026 S3 Vectors added full-text (BM25) and hybrid
    search, fused with RRF. A Bedrock Knowledge Base still offers no `HYBRID` search on an S3 Vectors
    store, so our query Lambda embeds the question with Titan V2 and calls `QueryVectors` itself, then
    1 Converse call writes the answer. `RetrieveAndGenerate` is the rollback. The evidence (dev,
    2026-11-26): on 8 exact-code questions the right page came first in 5, not 4; IDN-388 moved from rank
    10 to 2; recall@12 was equal. The AgentCore judges, 2 runs each: relevance equal, correctness slightly
    up, faithfulness 1.0 against 0.983, from 1 case that semantic search refuses every time. The owner's
    rule was "hybrid unless the judges rank it lower". The exact index in DynamoDB still adds related
    links; it does not change the search or the answer.
    Backing: D-180; ADR-0017 amendment of 2026-11-26 (accepted risk 1 closed); `.claude/reports/retrieval-ab-2026-11-26.md`; deck slide 17.

14. **Is this agentic RAG?**
    No: it is retrieval with a grounding check, 1 search and 1 answer per question, and every answer
    passes `AnswerPolicy.finalise` or becomes a refusal. AWS describes an agent as a model with tools
    "orchestrated in a loop", where the model selects the tool (Generative AI Lens, "Agentic AI",
    read 2026-11-25). In our system the code fixes the order of steps, retrieval always runs, and the
    model chooses nothing. The API's `lane` value was `agentic`, a leftover name from before D-53; D-155 renamed it to `answer`. It is an owner decision, not a technical limit.
    Since D-148 the reasons are: Bedrock's agentic retrieval needs a Managed Knowledge Base, and we keep
    our own store; its guardrails cannot mask personal data; a loop costs an estimate of 1.6 to 3.5
    times as much per question, and the cost varies; and no evidence shows a need. Cost alone is no longer the reason. Agentic RAG, where the model
    plans sub-queries and searches several times, reopens only with evidence that multi-part
    questions fail, and then through a new ADR (D-142). We retrieve 12 chunks per question; in AWS's
    own example, 10 chunks already covered all 6 parts of a comparison question.
    Backing: D-142; ADR-0017 risk 3; https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/agentic-ai.html; AWS ML blog "Agentic retrieval with LangChain and Amazon Bedrock
    Knowledge Bases" (read 2026-11-25); D-148; deck slide 24 and backup slide 33; Amazon Bedrock Agents user guide, "Augment response generation for your
    agent with knowledge base" (agents-kb-add.html) and the AgentCore overview
    (what-is-bedrock-agentcore.html), both checked 2026-11-18.

15. **I am new to RAG. Is this the same as training the model on our docs?**
    No. The model learns nothing from our pages. For each question we search our pages first and give
    the model only the passages we found, with an instruction to answer from them and cite them.
    Delete a page, and after the next sync it can no longer be cited. Fine-tuning would need a new
    training run for each change, and a trained fact has no page to cite. Pasting every page into
    the prompt does not fit 960 projects and 127 spaces in 1 call (my estimate), and every question
    would pay for all of it.
    Backing: deck slides 3 to 6 and the backup slide "Why not fine-tune?"; `docs/research/rag-intro-explainers-2026-11-19.md`, sections 3 and 4;
    `docs/research/rag-talks-and-aws-diagram-style-2026-11-18.md`, section 1.

16. **What exactly does a guardrail block, and what does the user see?**
    Guardrail 1 blocks prompt attacks (HIGH) and 5 harmful-content types in the question. Sexual
    and hate are HIGH, and violence, insults and misconduct are MEDIUM, so ops words such as "kill
    the process" are less likely to be blocked (D-125). In the answer it masks 6 types of data:
    address, password, 2 AWS key types, card number and UK national insurance number. It does not
    mask email, phone or username: people ask the docs who to contact (D-125). It does not mask
    names: team names are also first names (D-118). Guardrail 2 scores whether the passages support the answer; below 0.7 it blocks. A
    question blocked by guardrail 1 reaches the user as "I can't help with this request." (titled
    "Outside what I can answer"). A grounding stop gives "I couldn't find a grounded answer in the docs."
    Both come with no citations. 0.7 is a first value; the golden set will calibrate it (ADR-0008).
    Backing: deck slides 11 and 12 (12: the live-demo refusal, audit trace `no-evidence`); `src/modules/answering/answer-policy.ts` (`GUARDRAIL_BLOCK_TEXT`, `REFUSAL_TEXT`, D-155); ADR-0008; `infra/constructs/query-api-construct.ts`; D-49, D-99, D-108,
    D-118, D-125 (`docs/decision-log.md`). The deck shows the D-125 settings as the live settings
    (owner decision, 2026-11-19).

17. **What is the system prompt?**
    We send our own prompt. On the default Converse path (D-180) it is `SYSTEM_PROMPT` in
    `src/adapters/bedrock/converse-generation.ts`: use only the numbered passages and cite them as [1], [2];
    our parser refuses a draft with an unknown citation or none. The `RetrieveAndGenerate` rollback uses
    1 prompt file in the query Lambda package (D-129); that template must contain `$search_results$` and
    `$output_format_instructions$`, or Bedrock returns no citations.
    Backing: backup slide "Sonnet 4.5 was Legacy, so Haiku 4.5"; `src/adapters/bedrock/converse-generation.ts`; `src/adapters/bedrock/s3-vectors-retrieval.ts`; D-58, D-100, D-129, D-180.

18. **Who owns this after the owner leaves at the end of the year?**
    The plan is the platform team: service accounts for GitLab and Confluence so no token
    belongs to a person (Jira later, with per-user access), and a separate company AWS account. `DEPLOYER.md` is the 1-page deploy guide.
    Backing: deck slide 23; `DEPLOYER.md`.

19. **Does it remember the conversation? Can I ask a follow-up?**
    Yes. Since D-180 the turns live in our own DynamoDB table, `ConversationTable`: the last 3 turns of a
    session, deleted by TTL 24 hours after the last turn. The browser sends the session id back in the
    header `x-rag-session-id`. A follow-up is first rewritten into a standalone question for the search;
    the guardrail and the answer get the original text. "New conversation" forgets the thread. Limits:
    the thread lives in memory in one browser tab, so a reload ends it; the grounding check sees the
    follow-up as typed, so a short follow-up may be refused more often. It costs 1 question of the daily
    cap per turn, plus 1 small rewrite call. In mode `none` whoever holds a session id can continue it (D-122).
    Backing: deck slide 7; D-120, D-180; `src/adapters/dynamo/dynamo-conversation-store.ts`.

20. **Are our Backstage TechDocs in the index?**
    Only through GitLab. Backstage itself is not a source: it is where you ask, through the chat widget
    and the backend plugin. TechDocs pages are built from Markdown files in GitLab repos. If that repo
    is on our GitLab list, the exporter reads its `.md` files like any other GitLab file (under the allowed path prefixes, if set). The citation
    then opens the file in GitLab, not the TechDocs page. A repo that is not on the list is not indexed.
    Teams adding their own repo with 1 line in `catalog-info.yaml` is a proposal (design 57 v3).
    Backing: deck slide 2 (note); `ingestion/gitlab_export/gitlab_client.py` (`.md` only, D-11; the
    `/-/blob/` citation URL); `.scratch/architecture-review-2026-11/backstage-host-brief.md`; ADR-0010.

21. **Why not use the native AWS services, such as AgentCore?**
    Most of the path is native already: a Bedrock Knowledge Base for indexing, S3 Vectors hybrid search, Converse,
    Guardrails for PII masking and the grounding check, AWS Budgets and the API Gateway throttle. Our own
    code is the freshness gate, the daily cap, the exact lookup, the audit record, the exporters and the
    Backstage per-user limits. A review on 2026-11-25, at 25 daily users, checked each native option.
    AgentCore Harness puts an agent loop in front of our 1-pass call: an estimate of 1.6 to 3.5 times the
    cost per question, and the Gateway Knowledge Base tool accepts only a Managed Knowledge Base. AgentCore Gateway
    can front our REST API. Its per-user limits need a per-user token and fail open, so they cannot hold
    "1 question in flight per user". Memory and Identity solve problems we do not have. A Managed
    Knowledge Base would add a reranker (S3 Vectors now has hybrid search itself, D-180), but it keeps its own store, and the owner
    requires our own S3 vector bucket (D-149). We do adopt AgentCore Evaluations to judge answer
    quality (ticket 73); today it is the only AgentCore part we use, offline on a laptop (D-154, D-155).
    AgentCore Gateway turns APIs into MCP tools for agents, with per-user identity, rate limits and traces.
    Our users ask through Backstage, not through an agent, so for the launch nothing would call it. As a front
    door for Backstage alone it does not beat what we have: its limits are approximate and fail open. It is the
    chosen next step for agents: the owner decided on 2026-11-26 (D-162) that our MCP server runs on
    AgentCore Gateway, an API Gateway stage target pointing at `POST /query`; we write the tool
    definition, AWS runs the MCP endpoint. First clients: Cursor and Kiro. Not built, not MVP.
    `[VERIFY]` the company counts a Gateway-hosted MCP as our own (D-152). Every call would still pass our
    grounding check, PII masking, cap and audit, for under 0.10 USD a month, with the company's Entra ID as the identity provider.
    Backing: `docs/research/why-not-native-aws-2026-11-25.md`; `docs/research/why-not-x-and-aws-samples-2026-11-25.md` (The case for AgentCore Gateway); D-148; D-149; D-142; D-151; D-152; D-162; ADR-0017 (amendments of 2026-11-25).

22. **Why not Strands Agents or LangChain?**
    Both are frameworks for agents that choose tools in a loop. Our answer path is fixed code: 1 search,
    1 Bedrock call, then 1 grounding check. For a fixed order of steps, the Strands docs describe a "workflow" as
    plain code that calls agents in order, so Strands would wrap our 1 call and remove no code. LangChain
    would add 3 packages around that call and still leave the cap, the grounding check and the audit to
    us, so it fails our rule "use a library when it removes more code than it adds" (AGENTS.md rule 11). If the golden set shows that multi-part questions fail, a loop
    reopens through a new ADR (D-142), and a Strands loop is the option approved in advance.
    Backing: `docs/research/why-not-x-and-aws-samples-2026-11-25.md` (Why not X?); D-142.

## Rehearsal plan

1. Run-through 1, alone, with the presenter view (`pnpm run dev` in `presentation/slidev`, then
   press the presenter key named in its README): read every note aloud, note the time at slides
   8, 16 and 22 against the [min X] marks in the notes. Read only the "Say" part.
2. Run-through 2, standing, with a timer: cut what pushed you past the marks. If behind, say
   slides 14 and 15 in 1 sentence each, and slide 23 in 1 sentence. The summary slide must start
   by minute 25.
3. Run-through 3 the morning of the talk, from the PDF only, so the backup works without the
   build.
4. Breaths: stop for one after the architecture slide and after the evidence slide; ask "what
   would you have done differently?" before the choice slides (16 to 19).
5. Backup: `presentation/rag-system-talk.pdf` and the dark variant on the laptop. The demo is live
   (deck slide 20, under 60 seconds); if it fails, the next slide shows the same 3 questions as screenshots.
6. After the talk: write the questions you did not expect into this file.
