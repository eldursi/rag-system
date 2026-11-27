# Agentic RAG: where it could help this system, and where it does not (2026-11-26)

> **Closed: D-142. No answer path runs an agentic loop.** This page is an archived record.

Owner question (2026-11-26): "There are other uses for agentic RAG in our system. We have not done it, but is
there any benefit in doing it?" This page is a dated record. It changes no code, configuration, ADR or decision.
No AWS resource was changed. The only AWS calls were 3 read-only CloudWatch Logs Insights queries on the dev
audit log group `/rag/audit-retrieval` (last 30 days, read 2026-11-26).

**Follow-up (2026-11-26, later the same day).** B1 and B2 are built: ticket 79 as `eval/draft_golden_set.py`
([D-172](../../decision-log.md#d-172)), ticket 80 as a saved Logs Insights query ([D-171](../../decision-log.md#d-171)).
The reason `rag-no-references` on this page is the old name of `no-evidence` (D-108); the query filters
`no-evidence` and `answerability` only. The D-142 notes on query decomposition and on libraries were corrected
the same day.

**Terms.** RAG (retrieval-augmented generation) means: search the documents, then let a model answer from what
it found. *Agentic RAG* means a model decides some of the steps: it plans sub-questions, searches more than once,
judges the evidence, or calls tools. This page reads "agentic" broadly. It covers the answer path and also the
work around it (ingestion, evaluation, feedback, the MCP server).

**Method.** I read the repo records first (AGENTS.md rule 5, D-142, D-148, D-149, D-154, D-162, the 3 research
pages of 2026-11-25, tickets 13, 21, 42, 71, 73 and 76, and the code). Then I checked each claim against AWS
documentation (after loading the AWS `amazon-bedrock` skill), AWS blog posts and 4 peer-reviewed or widely cited
papers. The agent-written records were treated as claims to test, not as facts. Each use answers "why not the
native AWS option?".

## Summary

1. **On the answer path, the benefit is real but small at our load, and unmeasured.** The research shows that
   iterative retrieval helps multi-hop questions (up to 21 points better retrieval in IRCoT [P1]). It also shows
   that routing only complex questions to the expensive path beats always using it [P2]. AWS says the same: start
   with 1 search and "evaluate against representative questions" before raising the iteration limit [A3]. We have
   no real questions yet. If 10 % of questions are multi-part and the 1-pass path fails 1 in 4 of them, a loop
   could fix about 3 questions a day at 125 a day. That is a proposed scenario, not a measurement.
2. **The cheapest answer-path lever is already built and off: `QUERY_DECOMPOSITION`.** It is a native setting
   inside the same `RetrieveAndGenerate` call. It splits a compound question, searches once per part and pools the
   results [A1]. It uses 1 unit of the daily cap and keeps PII masking and the grounding gate. It does not judge
   the evidence and search again, so it is not the loop that D-142 forbids. Ticket 21 already measures it.
   Turn it on only when the golden set shows it wins.
3. **The native agentic engine, `AgenticRetrieveStream`, stays closed.** It works only on a Managed Knowledge Base
   (closed, D-149), and its guardrails support only `BLOCK`, not `MASK` [A2]. Nothing on this page reopens it.
4. **Off the answer path, 2 uses are worth doing soon, and neither touches D-142.**
   (a) A drafting assistant for the golden set: a model proposes questions and expected answers from real pages,
   and the owner approves them. Ticket 13 blocks tickets 14, 21, 42 and the calibration in 73, so this has the
   widest effect. (b) A weekly "unanswered questions" report from the audit log. The audit record already holds
   the question and the refusal reason (`trace[0].type`, for example `no-evidence`). It needs a saved query, not an
   agent, until the volume grows.
5. **The MCP server (D-162) is where agentic RAG reaches users without breaking D-142.** The coding agent in
   Cursor or Kiro is the loop: it can call `ask_the_docs` several times for 1 task. Each call still runs our
   1-pass path, the grounding gate, PII masking, the cap and the audit. The risk moves to the cap: 1 agent task can
   spend many cap units.
6. **The other uses are "later" or "no".** LLM feedback triage, LLM metadata extraction, contradiction detection
   and contextual chunk enrichment each cost more effort than their benefit at about 25 users, or need data we do
   not have.

## Facts about today's path that matter here

| Fact | Evidence |
|---|---|
| 1 question runs 1 `RetrieveAndGenerate` call, then 1 grounding check in `AnswerPolicy.finalise` | AGENTS.md rule 5; `src/adapters/bedrock/s3-vectors-retrieval.ts` `send` |
| The path already makes up to 3 *fixed* model calls: a follow-up rewrite (inside the call), generation, and the answerability judge | `docs/research/cost-per-request-2026-11-25.md` (measured token events); `src/compose.ts` (`BedrockAnswerability`, on unless `ANSWERABILITY_CHECK=off`) |
| D-142 forbids a *variable* number of calls (plan, retrieve, judge, retrieve again), not a fixed sequence | D-142 "The rule" and reason 2 |
| `QUERY_DECOMPOSITION` is built, off by default, and counts as 1 cap unit | `src/compose.ts` line 189; `deployment/production.json` `queryDecomposition: false`; D-120 cost note in `docs/decision-log.md` |
| Cost per question: about 0.007 USD measured on the sample corpus; 0.0114 USD estimated for real chunks; 31 USD a month at 2,750 questions | `cost-per-request-2026-11-25.md`; `why-not-native-aws-2026-11-25.md` |
| An agent loop: 1.6 to 3.5 times today. This is a price model with assumed token counts, not a measurement | D-148 "Corrected figure" |
| Dev latency, last 30 days (test traffic on 11 sample pages, not real use): answered n = 60, p50 3,303 ms, p95 4,231 ms, max 6,757 ms; refused n = 60, p50 1,575 ms | Logs Insights on `/rag/audit-retrieval`, field `latencyMs`, read 2026-11-26 |
| Refusal reasons are already in the audit record. Dev, 60 refusals: `guardrail-intervened/input` 15, `no-evidence` 11, `answerability` 9, `guardrail-intervened` 9, `grounding:GROUNDING` 5, `guardrail-intervened/output` 5, `rag-no-references` 2, none 4 | Logs Insights, `stats count(*) by trace.0.type`, read 2026-11-26. 1 record read whole: `outcome: "refused"`, `trace: [{"step":0,"type":"no-evidence"}]`, `citedUris: []` |
| Golden set: 9 starter cases on the sample corpus, 2 of them multi-hop (m1, m2). All 9 passed live on 2026-11-25. 2 comparison cases (m6 with 6 parts, m7) are only in the draft | `eval/golden_set.json`; ticket 73 comments (D-155); ticket 13 comments |
| No real corpus in dev (GitLab token HTTP 401), no approved golden set, no real question mix | `docs/system/system-map.md`; ticket 13 (`needs-info`) |

Those dev counts are test traffic. They show the fields work. They say nothing about the real refusal rate.

## Findings: answer-path uses

### A1. Native query decomposition (`QUERY_DECOMPOSITION`)

- **What it does.** AWS: "Query decomposition is a technique used to break down a complex queries into smaller,
  more manageable sub-queries ... Enabling this option may result in multiple queries being executed against your
  Knowledge Base" [A1]. It runs inside the 1 `RetrieveAndGenerate` call.
- **Benefit.** Multi-part and comparison questions get evidence for each part. The AWS post in D-142 measured
  1 search covering 4 of 6 parts with 5 results and 6 of 6 with 10 [A4]. We already retrieve 12, so breadth may
  cover most parts before decomposition is needed.
- **D-142.** Outside it. It plans sub-queries but does not judge the evidence and search again. Rule 5 holds:
  the answer still ends in `AnswerPolicy.finalise`.
- **Cost and latency.** AWS publishes no separate price. It adds 1 model step to split the question, plus more
  passages for generation `[VERIFY]` in a dev run. Estimate: under 0.006 USD more a question, under 17 USD a month
  at 2,750 questions. Latency rises by 1 model step `[VERIFY]`.
- **Risk.** PII masking and the grounding check stay as they are (same call, same guardrail). Which model splits
  the question, and so in which Region, is not documented `[VERIFY]`; the generation model is an `eu.` profile.
  The answer can get worse on simple questions; the code comment says "it isn't always a win".
- **Why not native?** It *is* the native option for our KB type.
- **Needs.** The golden set (ticket 13). Ticket 21 already plans the comparison with cost and p95 latency.

### A2. A custom retrieve-judge-retrieve loop (Strands or AgentCore Harness over our KB)

- **What it does.** A planner model splits the question, calls `Retrieve` on our KB, judges coverage, and searches
  again until done or out of iterations. Self-RAG [P3] and CRAG [P4] are research forms: CRAG uses "a lightweight
  retrieval evaluator" whose confidence triggers a corrective search [P4].
- **Benefit.** Better multi-hop answers. IRCoT reports "up to 21 points" better retrieval and "up to 15 points"
  better QA on 4 multi-step datasets [P1]. Those are public benchmarks of multi-hop questions, not internal
  how-to questions. Our share of such questions is unknown.
- **D-142.** Inside it. It is exactly the forbidden loop. Only the reopen path applies (below).
- **Cost.** 1.6 to 3.5 times today per routed question (price model). With routing, only the multi-part share pays
  it: at 10 % routed, the monthly cost rises by about 6 to 25 % (arithmetic on the price model).
- **Latency.** Each extra model step adds about 1.5 to 3.5 s on dev figures (refused and answered p50 above). 3 to
  4 steps stay under the REST API integration timeout of 29 s (default) but triple today's wait.
- **Risk.** A variable number of model calls per cap unit (D-53); the grounding check must run once on the final
  answer with all passages; PII masking must be applied on each Converse call or after the loop; the citations pass
  through more code.
- **Why not native?** The native loop (A3) is closed. AgentCore Harness is the managed form of this option
  (`agentcore-fit-2026-11-25.md`); its KB tool needs a Managed KB, so it would need our own tool Lambda.

### A3. Bedrock agentic retrieval (`AgenticRetrieveStream`)

- **Current state.** The API now takes `maxAgentIteration` 0 to 5: 0 is passages only, 1 is single-shot RAG,
  2 to 5 is agentic [A3]. AWS: "Selecting the mode is application logic, not automatic routing provided by this
  parameter" [A3].
- **Constraints.** "Agentic retrieval only supports managed Amazon Bedrock knowledge bases"; "only the `BLOCK`
  action is supported. The `MASK` action is not supported with agentic retrieval" [A2].
- **Verdict.** Closed. The Managed KB is closed (D-149) and our output guardrail masks personal data (D-125).
  Not a new proposal; recorded so the question is answered.

### A4. A bounded corrective retry after a grounding refusal

- **What it does.** When the grounding check refuses, rewrite the question once and run the path again (CRAG-like
  [P4]). The only retry today is technical: when Bedrock refuses a session id, the call runs once more without it,
  inside the same cap unit (D-120 cost note). It does not judge the answer.
- **Benefit.** It could turn some false refusals into answers. D-163 saw "How do I roll back a bad deployment?"
  refused at grounding score 0.58 once, although it passed before. A retry hides that variance; it does not fix it.
- **D-142.** Inside it (it judges, then retrieves again). It also doubles the grounding cost on refused questions.
- **Better first step.** Measure the false-refusal rate on the golden set and tune the threshold (D-163 already
  says so), or try the Standard grounding tier (`why-not-x-and-aws-samples-2026-11-25.md`).

## Findings: uses off the answer path

None of these run in `POST /query`, so D-142 and rule 5 do not apply. Each must still keep EU residency
(an `eu.` profile, AGENTS.md rule 1), name its data in `docs/system/data-flow-inventory.md`, and pass rule 11.

### B1. Golden-set drafting assistant (ticket 13)

- **What it does.** A script samples real pages, asks a model for candidate questions with expected answers and
  the source path, adds multi-part and comparison variants, and a second pass critiques them. The owner approves or
  edits. AWS describes the same workflow: generate questions, answers and the supporting text, "evolve" the
  question style, then filter "using domain experts or LLMs using critique agents" [A5].
- **Benefit.** Ticket 13 blocks tickets 14 (model choice), 21 (decomposition and reranking), 42 (keep the
  answerability judge?) and step 3 of 73 (judge calibration). It is also the evidence D-142 needs. A draft lowers
  the owner's work from writing cases to reviewing them.
- **Cost.** One-off. Estimate: 300 pages at 3,000 tokens in and 600 out, 2 passes, on Haiku 4.5 `eu.` prices:
  about 4 USD.
- **Risk.** Synthetic questions lean toward easy, single-page questions and the model's wording. They cannot replace
  harvested real questions: the general-use gate requires `harvested-real-queries` (`eval/general-use-gate.mjs`).
  Use it to seed and to add multi-part cases; keep real questions as the base.
- **Why not native?** Bedrock evaluation jobs and AgentCore Evaluations score a dataset; they need the dataset with
  ground truth first [A6]. No AWS service writes the golden set for us.
- **Needs.** The real corpus synced (the GitLab token), and an owner who reviews.

### B2. "Unanswered questions" report from refusals (corpus gaps)

- **What it does.** A weekly query on the audit log: `outcome = 'refused'` and `trace.0.type` in (`no-evidence`,
  `rag-no-references`, `answerability`), grouped by question. The content owners see what people ask that the
  corpus cannot answer.
- **Benefit.** It is the direct path from user need to a new or fixed page, and it feeds real cases into the golden
  set. It is also the cheapest early signal for D-142: refused multi-part questions show up here.
- **Agentic part, later.** A model can cluster similar questions and suggest the likely page owner. At 125 questions
  a day the refused list is short enough to read by hand. Add the model only when it is not (for example, more than
  50 refused questions a week; a proposed number).
- **Risk.** `queryText` can hold personal data and is kept 1 month (data-flow inventory). A report that copies
  questions out of CloudWatch is a new copy: keep it inside the 1-month retention, or show counts and a link to the
  query. D-167 kept the question out of the feedback email for this reason.
- **Why not native?** CloudWatch Logs Insights is the native tool, and the fields already exist. A saved query or a
  dashboard widget is enough.

### B3. Feedback triage (thumbs-down plus category to owner and fix)

- **What it does.** A model reads a thumbs-down, its category (`not-factually-correct`, `outdated`,
  `missing-source`, `other`), the comment and the cited pages, and suggests the page owner and the fix.
- **Benefit.** Low at our load. D-167 already emails at most 25 thumbs-down reports a day with `traceId`,
  `category` and `comment`. A person can triage a few a week faster than they can check a model's suggestion.
- **Risk.** The model would need the question and the answer, which D-167 deliberately keeps out of the email.
- **Verdict.** Later, if thumbs-down reports pass about 20 a week (proposed number).

### B4. Ingestion helpers

| Helper | Benefit | Evidence | Cost and risk | Verdict |
|---|---|---|---|---|
| Contextual chunk enrichment (a model adds 1 to 2 lines of document context to each chunk before embedding) | Fewer retrieval misses | Anthropic measured top-20 retrieval failures down 35 % (contextual embeddings) and 49 % (plus contextual BM25) on their datasets; one-off cost "$1.02 per million document tokens" with their model [P5]. AWS shows it on a Bedrock KB through a custom chunking Lambda [A7] | Our chunking is `SEMANTIC` and a chunking change is a one-way door (AGENTS.md). A `POST_CHUNKING` Lambda can add chunk metadata with a native strategy [A8]; whether it may change the chunk text is `[VERIFY]`. Full re-embed. Every changed page pays again. Corpus size is an estimate | Later, only if ticket 21 shows retrieval misses that breadth, decomposition and reranking do not fix |
| LLM extraction of identifiers or metadata from page text | Exact lookup for identifiers a page does not declare | None for our corpus. D-166 already parses front-matter identifiers with 1 deterministic parser | A wrong identifier pollutes the exact table, which needs high precision (1 owner page per identifier). Metadata budget is 921 bytes and 30 keys | No |
| Stale or contradictory page detection (a model compares near-duplicate pages) | Content owners fix conflicts that confuse answers | No primary evaluation found for internal wikis `[VERIFY]` | Pairs grow fast with corpus size; false alarms; no owner workflow exists to act on them | Later, after B2 shows that conflicts cause wrong answers |

### B5. Live answer-quality sampling (AgentCore Evaluations online)

- **What it does.** AgentCore samples 0.01 to 100 % of live sessions from CloudWatch and scores them with built-in
  judges; scores become CloudWatch metrics and can alarm [A9]. Only judges without ground truth run online [A10].
- **Benefit.** It shows quality drift after a model, prompt or corpus change, between golden-set runs.
- **Cost.** Estimate at 10 % of 2,750 answers, 3 built-in judges, 4,000 tokens in and 300 out each, at 2.40 and
  12.00 USD per million tokens (ticket 73): about 11 USD a month.
- **Risk.** It needs spans from the query Lambda and CloudWatch Transaction Search (ticket 73 research); it stores
  questions and answers as spans (a new data-flow entry).
- **Verdict.** Later. AgentCore Evaluations is already adopted (D-149, D-154); this is its online mode. Do it after
  the golden set sets the bars, as ticket 73 step 4 says.

### B6. The MCP server for IDE agents (D-162, ticket 76)

- **What it does.** Cursor or Kiro call 1 tool, `ask_the_docs`, through AgentCore Gateway. The client agent plans
  and may call the tool several times for 1 task. Our server stays 1-pass.
- **Benefit.** Engineers get cited answers inside the IDE. Multi-hop work happens in the client, which we do not pay
  for or run. This gives most of the agentic benefit with no change to D-142.
- **Risk.** Cap and cost: 1 agent task can spend many cap units, and the cap is org-wide (125 a day). Gateway
  per-user limits are approximate and fail open (`why-not-native-aws-2026-11-25.md`). The tool description must ask
  for 1 focused question per call, and the audit should mark MCP calls so their share is visible.
- **Do not add.** A passages-only tool (retrieval without generation). It would let the client model answer from raw
  passages with no grounding check, which breaks rule 5's intent (every answer passes `AnswerPolicy.finalise`).
- **Verdict.** As decided: later, not MVP (D-154, D-162). Not a new proposal.

## Recommendation (the owner decides)

Ranked by benefit against cost and risk. "Now" means the next piece of work it unblocks; nothing here is MVP.

| Rank | Use | D-142 | Benefit | Cost and risk | When |
|---|---|---|---|---|---|
| 1 | B1 Golden-set drafting assistant | Outside | High: unblocks tickets 13, 14, 21, 42, 73 and the D-142 evidence | About 4 USD one-off (estimate); synthetic bias, owner review needed | Now, as soon as the real corpus syncs |
| 2 | B2 Unanswered-questions report (saved Logs Insights query) | Outside | Medium to high: shows corpus gaps and real multi-part questions | Near 0; keep copies within 1-month retention | Now (no model). Add model clustering later |
| 3 | A1 `QUERY_DECOMPOSITION` on, if it wins | Outside (1 call, 1 unit) | Medium for multi-part questions | Under 17 USD a month (estimate); 1 more model step; splitter Region `[VERIFY]` | With ticket 21, after ticket 13 |
| 4 | B6 MCP server, client is the agent | Outside | Medium: agentic use for engineers, no loop on our side | Cap use per agent task; fail-open Gateway limits | Later, as decided (ticket 76) |
| 5 | B5 Online answer sampling | Outside | Medium: drift detection | About 11 USD a month at 10 % (estimate); spans and Transaction Search; new stored data | Later, after ticket 13 bars |
| 6 | B3 LLM feedback triage | Outside | Low at 25 users | Needs question and answer text (PII) | Later, above about 20 thumbs-down a week |
| 7 | B4 Contextual chunk enrichment | Outside | Possibly medium on retrieval | One-way door risk, full re-embed, cost grows with corpus | Later, only if ticket 21 shows retrieval misses |
| 8 | A2 Custom loop with routing (Strands or Harness) | Inside | Low in absolute terms now (about 3 questions a day in the scenario above) | 1.6 to 3.5 times on routed questions (price model); variable calls; latency triples | Only through the D-142 reopen evidence below |
| 9 | A4 Corrective retry after refusal | Inside | Low: hides variance | Doubles grounding cost on refusals | No; tune the threshold first |
| 10 | B4 LLM identifier extraction; A3 `AgenticRetrieveStream`; passages-only MCP tool | A3 inside | None that the deterministic or closed options do not cover | Pollutes the exact table; Managed KB closed and no `MASK`; bypasses the gate | No |

### Evidence that would justify reopening D-142 (proposed numbers; the owner sets them)

D-142's trigger says "multi-part, comparison or multi-hop questions fail". This makes it testable. Reopen only when
all 5 hold:

1. **Question mix.** In at least 200 real questions harvested from the audit log (within the 1-month retention),
   at least 10 % are multi-part, comparison or multi-hop. Classify by hand, or by a model checked on 50 by hand.
2. **Golden set.** Ticket 13 is approved and holds at least 20 such cases drawn from those real questions. Each
   expected answer names every part (D-155: Correctness is only as strict as the expected answer).
3. **Cheap levers first.** Ticket 21 is done: `numberOfResults`, `QUERY_DECOMPOSITION` and reranking were measured,
   and the best 1-pass setting is live.
4. **Failure.** With that setting, at least 25 % of the multi-part cases still fail: a part is missing (hand-scored),
   Correctness is under its bar, or the answer is refused although the corpus holds it.
5. **Pilot.** A dev pilot of a routed loop on the same cases passes at least 15 points more of them, with no fall on
   single-part cases, p95 latency at most 15 s, PII masking kept, every model call in the EU, and the cost inside the
   monthly budget (D-147).

If 1 or 4 fails, the answer is "no need": the 1-pass path covers the real questions. If 5 fails, the loop does not
earn its cost.

## Where this page disagrees with the agent-written records

1. **D-142 lists `QUERY_DECOMPOSITION` nowhere.** It is the in-call form of the "plan sub-queries" step and the
   cheapest answer to the D-142 trigger. The reopen path should require ticket 21's measurement first (condition 3
   above). Not changed here.
2. **Ticket 21 says the Managed KB is "ruled out by cost".** The reason that holds is the owner's store requirement
   (D-149); D-148 already says cost is minor. Not changed here.
3. **"No agentic loop" is sometimes read as "no models outside the answer call".** The path already makes up to 3
   fixed model calls. D-142 forbids a variable number of calls on the answer path; it says nothing about ingestion,
   evaluation or reports. The uses in section B are open under the current rules.

## Sources (all read 2026-11-26)

AWS:

- [A1] Configure and customize queries and response generation, "Query decomposition": https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-config.html
- [A2] Use agentic retrieval to query a knowledge base, "Considerations": https://docs.aws.amazon.com/bedrock/latest/userguide/kb-test-agentic-retrieve.html
- [A3] AWS ML blog, "Single-shot and agentic retrieval with Amazon Bedrock Managed Knowledge Base" (image path dated 2026-11-02): https://aws.amazon.com/blogs/machine-learning/single-shot-and-agentic-retrieval-with-amazon-bedrock-managed-knowledge-base/
- [A4] AWS ML blog, "Agentic retrieval with LangChain and Amazon Bedrock Knowledge Bases" (read 2026-11-25, cited in D-142): https://aws.amazon.com/blogs/machine-learning/agentic-retrieval-with-langchain-and-amazon-bedrock-knowledge-bases/
- [A5] AWS ML blog, "Generate synthetic data for evaluating RAG systems using Amazon Bedrock": https://aws.amazon.com/blogs/machine-learning/generate-synthetic-data-for-evaluating-rag-systems-using-amazon-bedrock/
- [A6] Evaluate the performance of Amazon Bedrock resources ("The dataset must also include 'ground truth'"): https://docs.aws.amazon.com/bedrock/latest/userguide/evaluation.html
- [A7] AWS ML blog, "Contextual retrieval in Anthropic using Amazon Bedrock Knowledge Bases": https://aws.amazon.com/blogs/machine-learning/contextual-retrieval-in-anthropic-using-amazon-bedrock-knowledge-bases/
- [A8] Use a custom transformation Lambda function to define how your data is ingested: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-custom-transformation.html
- [A9] AWS ML blog, "Build custom code-based evaluators in Amazon Bedrock AgentCore", "Online evaluation": https://aws.amazon.com/blogs/machine-learning/build-custom-code-based-evaluators-in-amazon-bedrock-agentcore/
- [A10] AWS ML blog, "Evaluate any agent framework with Amazon Bedrock AgentCore Evaluations": https://aws.amazon.com/blogs/machine-learning/evaluate-any-agent-framework-with-amazon-bedrock-agentcore-evaluations/

Research:

- [P1] Trivedi et al., "Interleaving Retrieval with Chain-of-Thought Reasoning for Knowledge-Intensive Multi-Step Questions" (IRCoT), ACL 2023: https://arxiv.org/abs/2212.10509
- [P2] Jeong et al., "Adaptive-RAG: Learning to Adapt Retrieval-Augmented Large Language Models through Question Complexity", NAACL 2024: https://arxiv.org/abs/2403.14403
- [P3] Asai et al., "Self-RAG: Learning to Retrieve, Generate, and Critique through Self-Reflection", ICLR 2024: https://arxiv.org/abs/2310.11511 (abstract not re-read for this page `[VERIFY]`)
- [P4] Yan et al., "Corrective Retrieval Augmented Generation" (CRAG), 2024: https://arxiv.org/abs/2401.15884
- [P5] Anthropic, "Introducing Contextual Retrieval": https://www.anthropic.com/news/contextual-retrieval
- Background: Singh et al., "Agentic Retrieval-Augmented Generation: A Survey on Agentic RAG" (v4, 2026-04-01) lists "evaluation, coordination, memory management, efficiency, and governance" as open challenges: https://arxiv.org/abs/2501.09136

Repo: AGENTS.md rules 1, 5, 11; D-53, D-120, D-125, D-142, D-147, D-148, D-149, D-154, D-155, D-162, D-163, D-166,
D-167; tickets 13, 21, 42, 71, 73, 76; `src/compose.ts`; `src/adapters/bedrock/s3-vectors-retrieval.ts`;
`eval/golden_set.json`; [why-not-native-aws-2026-11-25.md](../../research/why-not-native-aws-2026-11-25.md);
[agentcore-fit-2026-11-25.md](agentcore-fit-2026-11-25.md);
[why-not-x-and-aws-samples-2026-11-25.md](../../research/why-not-x-and-aws-samples-2026-11-25.md);
[cost-per-request-2026-11-25.md](cost-per-request-2026-11-25.md).
