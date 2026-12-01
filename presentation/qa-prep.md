# Q&A preparation and rehearsal plan

The 22 questions a principal or platform engineer, or someone new to RAG, is most likely to ask.
Each has a short answer and 1 "Backing:" line. Read the backing page before the talk, and quote its
numbers, not these.

## The 22 hardest questions

1. **Where does our data go? Is it really in the EU?**
   Every stack is in eu-west-1, and the vectors sit in an S3 Vectors bucket there. Model calls use an
   `eu.` inference profile, which routes only to 6 EU Regions; the query role may call models only
   there. The deploy check refuses a model that routes outside those 6 Regions. Bedrock logs no prompts unless we turn
   on invocation logging, and it is off in dev.
   Backing: `docs/system/data-flow-inventory.md`; `infra/model-region-check.ts`; `EU_INFERENCE_REGIONS` and `assertEuModelArn` in `infra/config.ts` (D-204).

2. **Why is there no per-user authorisation?**
   The corpus rule replaces it: we index only sources whose content owner confirms that every employee may
   read them. The API has 2 modes. Mode `none` is the default: anyone who learns the URL can read the
   corpus, and the owner accepts that risk. Mode `secret-header` is built: then only the Backstage
   backend can call the API. Production stays in mode `none` until the owner decides. Every answer
   writes an audit record first (question and IP, kept 1 month): no record, no answer. Restricted
   content needs a new design, not a setting.
   Backing: ADR-0010, ADR-0019, ADR-0020; `infra/api-protection.ts`; `DEPLOYER.md`, "Questions for the owner".

3. **How do you stop hallucinations?**
   Every answer passes 1 grounding check. Guardrail 2 checks the answer against the passages and the
   question. Below the threshold, the user gets a refusal with no citations. A small non-answer check
   then refuses a grounded answer that does not answer the question. Guardrail 1 blocks prompt attacks on
   the way in and masks personal data on the way out. The audit record keeps the steps.
   Backing: `AnswerPolicy.finalise` in `src/modules/answering/answer-policy.ts`; `docs/system/architecture.md`.

4. **What does a question cost, and what limits the spending?**
   About 1 cent a question on Haiku 4.5. Dev caps at 40 questions a day, about 10 USD a month.
   Production caps at 125 a day with a 263 USD monthly budget: about 31 USD a month expected, about
   43 USD at the cap every day. We count questions because AWS Budgets data comes 8 to 12 hours late.
   The count stops the day at once (429). The monthly budget turns answering off, and a cost-anomaly
   monitor sends email. The Backstage backend also limits each user to 1 question at a time and 10 a
   minute.
   Backing: ADR-0007; `DEFAULT_DAILY_CAP` in `infra/config.ts`; `deployment/production.json`; `docs/system/alternatives-and-cost.md`.

5. **What happens when GitLab or Confluence is down?**
   The sync runs twice a day. A failed source releases its lock and keeps its last complete sync,
   and the other source still runs. Answers keep coming from the last index and show it as stale
   after 48 hours. An alarm emails `OpsAlerts` (no pager, no on-call). A listing error stops the run
   before anything is marked deleted. A batch that times out is marked incomplete, and the later
   batches still run. The next run resumes from the last checkpoint, saved every 200 documents. In
   dev, the failure path ran once, on a GitLab token that got 401.
   Backing: `docs/system/failure-modes.md`, "Document path"; `infra/constructs/export-all-construct.ts`; `ingestion/common/engine.py`.

6. **Why not fine-tune a model, or use a huge context window?**
   The index refreshes twice a day, so a fine-tuned model is stale the day it ships, and it cannot
   cite. All pages in 1 prompt do not fit 1 call, every question would pay for all of them, and the
   answer still could not say which page it came from. Retrieval can cite and can refuse.
   Backing: backup slide "Why not fine-tune?"; `docs/system/alternatives-and-cost.md`.

7. **Why S3 Vectors, and not a Managed KB, OpenSearch or pgvector?**
   The owner wants the vectors in our own S3 vector bucket. A Managed Knowledge Base keeps its own
   store, so it cannot meet that rule. Owning the store gives us a visible index, semantic chunking
   and Titan embeddings in eu-west-1. It also let us adopt the new S3 Vectors hybrid search through
   our own call. S3 Vectors has no cluster and costs cents a month at our size. OpenSearch Serverless
   bills every hour, even when idle, and Aurora pgvector is a database to run. Cost is a minor reason:
   a Managed KB would add a few USD a month.
   Backing: ADR-0017; `docs/research/why-not-native-aws-2026-11-25.md`.

8. **Why write your own exporters instead of the native connectors?**
   AWS no longer allows new Confluence connectors on our Knowledge Base type, and GitLab has no
   connector at all. Our exporters are 1 engine with 1 `adapter.py` per source. They sync only what
   changed, delete removed pages and honour the `deprecated` label. No connector does all of that.
   Backing: `ingestion/common/engine.py`; `docs/archive/research/managed-services-review-2026-11-18.md`.

9. **How does a withdrawn page disappear from answers?**
   A deleted page is removed at the next sync, at most 15 hours later (the longest gap between the
   03:00 and 12:00 UTC runs). Each sync lists every current page; a page no longer listed is removed.
   That covers deleted, archived, restricted and moved pages. Confluence has no activity feed for
   deletions, and webhooks need a Forge app (D-211). A page labelled `deprecated` is re-read, and the
   search filter hides it.
   For an urgent case, the Owner sets the Content pause: every question gets 503 until the Owner
   resumes.
   Backing: `docs/RUNBOOK.md`, "Content pause"; `SYNC_SCHEDULE_HOURS_UTC` in `infra/constructs/sync-timing.ts`; D-211.

10. **What is not proven yet?**
    A sync of real company pages: the dev GitLab token gets 401, and no Confluence space is set. So
    the ticket-code lookup table is empty, and the index shows as stale. Dev has indexed 21 sample
    pages (11 GitLab, 10 Confluence) and an upload test (indexed, found, deleted). Also not proven: a
    GitLab CI run, the `secret-header` mode in a deployed account, and a Backstage host.
    Spend under the cost tag is now visible: 1.17 USD for November (Cost Explorer, 30 Nov). Answer quality is judged only on sample pages, not on approved company answers. A live
    follow-up is proven (27 Nov).
    Backing: deck slides 3, 7 and 13; `docs/archive/live-proof-2026-11-26.md`; `docs/system/system-map.md`; D-205.

11. **What comes next?**
    Soon: the first real sync of GitLab and Confluence, an owner decision on the `secret-header`
    mode for production, and the first month of real cost under the cost tag. The company MCP gateway is
    decided: AgentCore Gateway in front of `POST /query`, first clients Cursor and Kiro; it is not
    built and not in the first release. Later: attachments (PDF, Word, Excel and draw.io files),
    more sources, and team opt-in with 1 line in `catalog-info.yaml` (a proposal). Images are out
    for now (owner, 27 Nov): serving them safely, cost and EU model choices are still open.
    Backing: deck slides 13 and 14; `docs/decision-log.md` ("Current decisions").

12. **How does my team get its docs in?**
    Today the content owner confirms that every employee may read the repo or space. Then the deployer
    adds the project path or space key to the allowlist file, and the next sync indexes it. The lists
    ship as files in the deploy package, because 960 project paths do not fit the 4 KB limit on Lambda
    environment variables. Next: 1 annotation line in the repo's `catalog-info.yaml` (a proposal).
    Backing: ADR-0010; `DEPLOYER.md`; `SOURCE_EXPORTS` in `infra/constructs/source-export-construct.ts`.

13. **Do you have hybrid search?**
    Yes. Hybrid search runs a keyword search and a vector search together. S3 Vectors added it on
    16 November. A Bedrock Knowledge Base cannot use it on S3 Vectors yet, so our Lambda embeds the
    question and queries the index itself; then 1 Converse call writes the answer. On 8 exact-code
    questions, the right page came first in 5, not 4, and recall at 12 was equal. The judges scored
    relevance the same and correctness slightly higher. There is 1 answer path:
    we deleted the `RetrieveAndGenerate` rollback on 27 November (D-203).
    Backing: D-180; `src/implementations/s3vectors/hybrid-retrieval.ts`; `scripts/retrieval-ab.ts`.

14. **Is this agentic RAG?**
    No. Every question gets 1 search and 1 answer, and every answer passes `AnswerPolicy.finalise` or
    becomes a refusal. The code fixes the order of steps; the model chooses no tools. It is an owner decision, not a technical limit. Bedrock's agentic retrieval needs a
    Managed Knowledge Base, its guardrails cannot mask personal data, and a loop costs an estimated
    1.6 to 3.5 times as much per question. Nothing shows that we need one. It reopens only with
    proof that multi-part questions fail, and a new ADR.
    Backing: D-142; `AGENTS.md` rule 5; backup slide "Why 1 retrieval pass, not an agent loop?".

15. **I am new to RAG. Is this the same as training the model on our docs?**
    No. The model learns nothing from our pages. For each question we search our pages first, and we
    give the model only the passages we found, with an instruction to answer from them and cite them.
    Delete a page, and after the next sync it can no longer be cited.
    Backing: deck slides 4 to 6; backup slide "Why not fine-tune?".

16. **What exactly does a guardrail block, and what does the user see?**
    Guardrail 1 blocks prompt attacks and 5 kinds of harmful content in the question. Sexual content
    and hate are at HIGH; violence, insults and misconduct are at MEDIUM, so ops words such as "kill
    the process" pass. In the answer it masks 6 types of data: address, password, 2 AWS key types,
    card number and UK national insurance number. It does not mask names, email, phone or username,
    because people ask the docs who to contact. Guardrail 2 refuses below a grounding score of 0.7.
    A blocked question shows "I can't help with this request." A grounding stop shows "I couldn't
    find an answer to this in the docs." Neither has citations. 0.7 is a first value; the Evaluation set
    will calibrate it.
    Backing: `INPUT_CONTENT_FILTERS` and `OUTPUT_PII_ENTITIES` in `infra/constructs/query-api-construct.ts`; `src/modules/answering/answer-policy.ts`; ADR-0008.

17. **What is the system prompt?**
    It is `SYSTEM_PROMPT`: use only the numbered passages and cite them
    as [1], [2]. Our parser refuses a draft with an unknown citation or none.
    There is no other prompt: the `RetrieveAndGenerate` prompt file was deleted (D-203).
    Backing: `src/implementations/bedrock/converse-generation.ts`.

18. **Who owns this after the owner leaves at the end of the year?**
    The plan is the platform team: service accounts for GitLab and Confluence, so no token belongs to
    a person, and a company AWS account. `DEPLOYER.md` is the deploy guide.
    Backing: deck slide 24; `DEPLOYER.md`.

19. **Does it remember the conversation? Can I ask a follow-up?**
    Yes. `ConversationTable` keeps the last 3 turns of a session and deletes them 24 hours after the
    last turn. The browser sends the session id back in `x-rag-session-id`. A follow-up is first
    rewritten into a standalone question for the search. "New conversation" forgets the thread, and
    a page reload ends it. Each turn costs 1 question of the daily cap, plus 1 small rewrite call. In
    mode `none`, whoever holds a session id can continue that conversation. Proven live in dev on
    27 Nov: "What is its escalation path?" answered in context, with a citation.
    Backing: `src/implementations/dynamo/dynamo-conversation-store.ts`; `src/modules/serving/session-binding.ts`; D-205.

20. **Are our Backstage TechDocs in the index?**
    Only through GitLab. Backstage is where you ask, not a source. TechDocs pages are built from
    Markdown files in GitLab repos. If the repo is on our GitLab list, the exporter reads its `.md`
    files like any other, and the citation opens the file in GitLab, not the TechDocs page.
    Backing: `ingestion/gitlab_export/gitlab_client.py`; ADR-0010.

21. **Why not use the native AWS services, such as AgentCore?**
    Most of the path is native already: a Bedrock Knowledge Base for indexing, S3 Vectors hybrid
    search, Converse, Guardrails, AWS Budgets and the API Gateway throttle. Our own code is the Spend stop
    and the Content pause, the daily cap, the exact lookup, the audit record, the exporters and the Backstage per-user
    limits. AgentCore Harness would put an agent loop in front of our 1 pass, at an estimated 1.6 to
    3.5 times the cost. AgentCore Gateway limits are approximate and let some requests through, so they cannot hold
    "1 question at a time per user". We use AgentCore Evaluations, offline, to judge answers. Our MCP
    gateway will run on AgentCore Gateway. Whether the company counts a Gateway-hosted MCP gateway as
    our own is not yet confirmed.
    Backing: `docs/research/why-not-native-aws-2026-11-25.md`; `docs/research/why-not-x-and-aws-samples-2026-11-25.md`; D-162.

22. **Why not Strands Agents or LangChain?**
    Both are frameworks for agents that choose tools in a loop. Our answer path is fixed code: 1
    search, 1 Bedrock call, then 1 grounding check. Strands would wrap our 1 call and remove no code.
    LangChain would add packages and still leave the cap, the grounding check and the audit to us. Our
    rule: a library must remove more code than it adds. If a loop reopens, Strands is a candidate.
    Backing: `AGENTS.md` rule 11; `docs/research/why-not-x-and-aws-samples-2026-11-25.md`.

## Rehearsal plan

1. Run-through 1, alone, in the presenter view (`pnpm run dev` in `presentation/slidev`, then `p`).
   Read only the "Say" part aloud. Note the time at slides 12, 22 and 26 against the time marks (min 9.5, 25 and 30.5).
2. Run-through 2, standing, with a timer. Cut what pushed you past the marks. If behind, say slides
   20 and 21 in 1 sentence each. The ask (slide 26) must start by minute 30.5.
3. Run-through 3, the morning of the talk, from the built `dist/` on the laptop, so you know the
   backup works without the network.
4. Breaths: stop for 1 after the first answer (slide 14) and after "What we have shown" (slide 24).
   Let the audience read slide 14 before you explain it.
5. Backup: the built HTML in `presentation/slidev/dist/` on the laptop. The demo is live on
   slides 14 and 18 (under 60 seconds each); if it fails, stay on the slide: it shows the recorded answer of 30 Nov.
6. After the talk: add the questions you did not expect to this file.
