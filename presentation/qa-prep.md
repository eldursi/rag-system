# Q&A preparation and rehearsal plan

For the 25-30 minute talk to about 120 engineers (2026-11-19). The 20 questions a principal or
platform engineer, or someone new to RAG, is most likely to ask, each with a short answer and the
page that backs it.
Read the page before the talk; quote its numbers, not these.

## The 20 hardest questions

1. **Where does our data go? Is it really in the EU?**
   Every stack is in eu-west-1 and the vectors sit in an S3 Vectors bucket there. Model calls use
   the `eu.` inference profile. The deploy refuses any destination outside the 8 European Regions
   in `infra/model-residency.ts`: eu-west-1, eu-west-2, eu-west-3, eu-central-1, eu-central-2,
   eu-north-1, eu-south-1 and eu-south-2. London and Zurich are in Europe but not in the EU.
   The owner decides separately whether to tighten the list. Prompts are not logged by Bedrock.
   Backing: `docs/system/data-flow-inventory.md`, D-45, D-56.

2. **Why is there no per-user authorisation?**
   The corpus rule replaces it: only sources a source owner has attested as readable by every
   employee are indexed (ADR-0010). The API is reached through Backstage's backend plugin, and the
   shared-secret mode (`secret-header`, ADR-0020) is built and intended for the company account.
   The repository default is mode `none`, so it is not enabled until the deploy sets it. Restricted
   content is a new architecture, not a setting.
   Backing: ADR-0010, ADR-0019, ADR-0020, `docs/owner-checklist.md` row 2.1.

3. **How do you stop hallucinations?**
   Every answer passes one grounding check: a Bedrock guardrail checks the answer against the
   retrieved passages and the question, and anything below the threshold becomes a refusal with
   no citations. A second guardrail blocks prompt attacks on the way in and masks PII on the way
   out. The audit record keeps the trace, so a wrong answer is traceable.
   Backing: `docs/system/architecture.md` (AnswerPolicy), D-49, D-99, D-108.

4. **What does a question cost, and what limits the spending?**
   About 1 cent of model tokens per question on Haiku 4.5 at list price, which is roughly 77 USD a
   month at 9,000 questions. A DynamoDB counter stops the day at the daily cap (429), a monthly
   budget trips a breaker that turns answering off, and Cost Anomaly Detection emails on a spike.
   The Backstage backend also limits each user to 1 question in flight and 10 a minute, and the
   whole service to 18 in flight (D-139). The cap check is 1 strongly consistent read plus 1 conditional write (D-138).
   Backing: `docs/aws-best-practices-2026-11-18.md` (Cost), D-84, `docs/requirements.md` NFR rows.

5. **What happens when GitLab or Confluence is down?**
   The sync runs twice a day; a failed source releases its lock, keeps the last good watermark, and
   the other source still runs. Answers keep coming from the last index, marked `index.stale`
   after 48 hours. `index.partial` shows only when the last committed source record says partial,
   and an alarm pages the on-call. Nothing is deleted on a failure.
   In the new sync (design 69 Shape C, deck slides 15 and 16; deployed to dev on 2026-11-25, no run yet), a batch that
   times out is marked incomplete and the later batches still run (D-136). Any other failure stops only
   its own source. The next run resumes from the last checkpoint (saved every 200 documents). If IngestAll cannot tell what a
   Knowledge Base job did, it alerts and keeps the lock until it expires (D-134).
   Backing: `docs/system/failure-modes.md` D1-D3, D-98, D-74, D-75; design 69 v5, section 6; D-133, D-134, D-136.

6. **Why not fine-tune a model or just use a huge context window?**
   The corpus changes twice a day, so a fine-tuned model is stale the day it ships, and it cannot
   cite. We have not measured the size or cost of all pages in 1 prompt. It would be much larger than
   retrieved context, and it still cannot say which page an answer came from. Retrieval with citations is a design that can cite and refuse.
   Backing: `docs/requirements.md` FR rows on citations and refusal; the deck's trade-off slide.

7. **Why S3 Vectors, and not a Managed KB, OpenSearch or pgvector?**
   We started in June on a Bedrock Managed Knowledge Base, but Bedrock runs its store, it has no
   GitLab connector, and its Confluence connector cannot drop a `deprecated` page; in July the owner
   chose our own Knowledge Base on S3 Vectors for low storage cost and full control (ADR-0015,
   ADR-0017, reconfirmed in D-52), and accepted that Haiku 4.5 generation costs more than the Managed KB (77 against 59 USD a month at 9,000 questions). Against the other stores, S3 Vectors has no cluster and costs cents
   a month at this size, while OpenSearch Serverless bills by the hour even when idle and Aurora
   pgvector adds a cost floor and a database to run. The price we accept is semantic-only search and
   our own exporters; the index mode is ENHANCED, verified live.
   Backing: deck slides 19 and 20; ADR-0015, ADR-0017, D-52; `docs/research/managed-services-review-2026-11-18.md`.

8. **Why write your own exporters instead of the native connectors?**
   AWS stopped allowing new Confluence and web-crawler connectors on this Knowledge Base type on
   2026-09-30, and GitLab has no connector at all. The exporters are one engine with one adapter
   per source: change-only sync with a SHA check, tombstones for deleted pages, and the
   `deprecated` label rule, none of which a connector offers.
   Backing: `docs/research/managed-services-review-2026-11-18.md`, D-50, D-77, D-101.

9. **How does a withdrawn page disappear from answers?**
   A deleted page is tombstoned at the next sync (at most 15 hours: the longest gap between the 03:00 and 12:00 UTC runs, D-137); a page labelled `deprecated`
   in Confluence is re-read and hidden by the retrieval filter; a quarantined newer version marks
   the old one deprecated. For an urgent case the runbook's pause returns 503 to every question
   until the operator resumes.
   Backing: `docs/RUNBOOK.md` (withdrawal), D-101, `docs/system/failure-modes.md` section D4.

10. **What is not proven yet?**
    A full sync against a real company GitLab project and Confluence space (the dev GitLab token
    gets HTTP 401, so the dev corpus is empty), the GitLab CI pipeline's first run, the secret-header mode in a deployed account,
    and the 48-hour stale warning. Follow-up questions are built and tested but not run on a deployed
    account in the company setup. Deploy 11 (2026-11-19, dev, mode `none`) showed follow-ups and the stale-session restart work. Bedrock's session lifetime is still not measured (D-120).
    Tagged spend is not proven either: the `project` cost tag became active in dev only on 2026-11-25
    (before that both budgets read 0), and spend under it is not yet checked. The company account still needs the tag activated.
    Backing: `docs/verification-2026-11-18.md` "Not proven and why"; tickets 63 and 02; deck slide 23.

11. **What comes next?**
    Soon: run the new sync on real data (design 69 Shape C, deployed to dev on 2026-11-25), turn on the secret-header mode in the company deploy (built, D-95 and ADR-0020; per-user
    access would need a new design), the first real sync of company GitLab and Confluence, and the
    first month of real cost under the active cost tag (dev since 2026-11-25; the company account is still to do). Later: images and architecture diagrams (a research
    spike first, ticket 62), Lucid diagrams (not researched yet), Jira and other sources (Jira was
    removed by D-47 and returns only with per-user access), team opt-in by `catalog-info.yaml`
    (design 57 v3, a proposal) and the Converse A/B (ticket 21).
    Backing: deck slides 24 and 25; tickets 57, 62, 63, 21; D-47, D-95.

12. **How does my team get its docs in?**
    Today: the source owner attests the repo or space is readable by every employee, and the
    deployer adds the project path or space key to the settings; the next sync indexes it. The lists
    ship inside the deploy package as JSON files, because 960 project paths (about 47 KB) do not fit
    the 4 KB limit on Lambda environment variables (D-121).
    Next phase: one annotation line in the repo's `catalog-info.yaml`.
    Backing: ADR-0010, `DEPLOYER.md` section 3, design 57 v3.

13. **Why no hybrid search?**
    Hybrid search runs a keyword search and a vector search together. Bedrock supports it only on
    Amazon RDS, OpenSearch Serverless and MongoDB Atlas, which all cost more (a cluster that runs
    all the time) and Atlas is a third-party processor; S3 Vectors costs cents a month but is
    semantic only. The exact index in DynamoDB only adds optional related links; it does not change retrieval or the answer.
    Identifier retrieval quality is an evaluation risk, and we revisit if the golden set shows identifier questions failing.
    Backing: `docs/research/rag-best-practices-check-2026-11-18.md` (practice 12, deviation 1).

14. **Is this agentic RAG?**
    No: it is retrieval with a grounding check, 1 search and 1 answer per question, and every answer
    passes `AnswerPolicy.finalise` or becomes a refusal. That is the owner's choice of cost and
    control over the highest accuracy (ADR-0017), not a technical limit. Agentic RAG, where the model
    plans sub-queries and searches several times, reopens only with evidence that multi-part
    questions fail, and then through a new ADR (D-142). Bedrock's own agentic retrieval does not fit
    today: it needs a Managed Knowledge Base, its guardrails can block but not mask personal data,
    and the Region of its planner model is not stated. We retrieve 12 chunks per question; in AWS's
    own example, 10 chunks already covered all 6 parts of a comparison question.
    Backing: D-142; ADR-0017 risk 3; AWS ML blog "Agentic retrieval with LangChain and Amazon Bedrock
    Knowledge Bases" (read 2026-11-25); deck slide 25; Amazon Bedrock Agents user guide, "Augment response generation for your
    agent with knowledge base" (agents-kb-add.html) and the AgentCore overview
    (what-is-bedrock-agentcore.html), both checked 2026-11-18.

15. **I am new to RAG. Is this the same as training the model on our docs?**
    No. The model learns nothing from our pages. For each question we search our pages first and give
    the model only the passages we found, with an instruction to answer from them and cite them.
    Delete a page, and after the next sync it can no longer be cited. Fine-tuning would need a new
    training run for each change, and a trained fact has no page to cite. Pasting every page into
    the prompt does not fit 960 projects and 127 spaces in 1 call (my estimate), and every question
    would pay for all of it.
    Backing: deck slides 3 to 7; `docs/research/rag-intro-explainers-2026-11-19.md`, sections 3 and 4;
    `docs/research/rag-talks-and-aws-diagram-style-2026-11-18.md`, section 1.

16. **What exactly does a guardrail block, and what does the user see?**
    Guardrail 1 blocks prompt attacks (HIGH) and 5 harmful-content types in the question. Sexual
    and hate are HIGH, and violence, insults and misconduct are MEDIUM, so ops words such as "kill
    the process" are less likely to be blocked (D-125). In the answer it masks 6 types of data:
    address, password, 2 AWS key types, card number and UK national insurance number. It does not
    mask email, phone or username: people ask the docs who to contact (D-125). It does not mask
    names: team names are also first names (D-118). Guardrail 2 scores whether the passages support the answer; below 0.7 it blocks. A
    blocked question or answer reaches the user as "I couldn't find a grounded answer in the docs."
    with no citations.
    Backing: deck slides 17 and 18; `infra/constructs/query-api-construct.ts`; D-49, D-99, D-108,
    D-118, D-125 (`docs/decision-log.md`). The deck shows the D-125 settings as the live settings
    (owner decision, 2026-11-19).

17. **What is the system prompt?**
    We send our own prompt. It is 1 file in the query Lambda package, and dev and production use the
    same file (D-129). Dev has run it since the deploys of 2026-11-25; before that the live system used
    Bedrock's built-in knowledge-base prompt. The template must contain `$search_results$` and
    `$output_format_instructions$`, or Bedrock returns no citations.
    Backing: deck slide 21 (consideration 3, note); `src/adapters/bedrock/s3-vectors-retrieval.ts`; D-58, D-100, D-129.

18. **Who owns this after the owner leaves at the end of the year?**
    The plan is the platform team: service accounts for GitLab and Confluence so no token
    belongs to a person (Jira later, with per-user access), and a separate company AWS account. `DEPLOYER.md` is the 1-page deploy guide.
    Backing: deck slide 24; `DEPLOYER.md`.

19. **Does it remember the conversation? Can I ask a follow-up?**
    Yes. A follow-up continues a Bedrock session: Bedrock creates the session id on the first answer,
    the browser sends it back in the header `x-rag-session-id`, and Bedrock reads the earlier turns in
    the same call. "New conversation" forgets the thread. Limits: the thread lives in memory in one
    browser tab, so a reload ends it; how long Bedrock keeps a session is not verified until a dev
    deploy (AWS re:Post says 24 hours); a short follow-up may be refused more often, because the
    grounding check sees it as typed. It costs 1 question of the daily cap per turn, plus the extra
    tokens of the rewrite.
    Backing: deck slide 8; D-120; `docs/research/bedrock-rag-sessions-2026-11-18.md`.

20. **Are our Backstage TechDocs in the index?**
    Only through GitLab. Backstage itself is not a source: it is where you ask, through the chat widget
    and the backend plugin. TechDocs pages are built from Markdown files in GitLab repos. If that repo
    is on our GitLab list, the exporter reads its `.md` files like any other GitLab file (under the allowed path prefixes, if set). The citation
    then opens the file in GitLab, not the TechDocs page. A repo that is not on the list is not indexed.
    Teams adding their own repo with 1 line in `catalog-info.yaml` is a proposal (design 57 v3).
    Backing: deck slide 2 (note); `ingestion/gitlab_export/gitlab_client.py` (`.md` only, D-11; the
    `/-/blob/` citation URL); `.scratch/architecture-review-2026-11/backstage-host-brief.md`; ADR-0010.

## Rehearsal plan

1. Run-through 1, alone, with the presenter view (`pnpm run dev` in `presentation/slidev`, then
   press the presenter key named in its README): read every note aloud, note the time at slides
   9, 15 and 21 against the marks in the notes (min 7.5, 13.75 and 20). Read only the "Say" part.
2. Run-through 2, standing, with a timer: cut what pushed you past the marks. If behind, say
   slides 15 and 16 in 1 sentence each, and slide 23 in 1 sentence. The last content slide must end
   by minute 25.
3. Run-through 3 the morning of the talk, from the PDF only, so the backup works without the
   build.
4. Breaths: stop for one after the architecture slide and after the evidence slide; ask "what
   would you have done differently?" before the "what we considered" slides (19 to 22).
5. Backup: `presentation/rag-system-talk.pdf` and the dark variant on the laptop; the 45-second
   demo is a recording made with `scripts/try-it.sh` while deploy 9 is live, never a live call.
6. After the talk: write the questions you did not expect into this file.
