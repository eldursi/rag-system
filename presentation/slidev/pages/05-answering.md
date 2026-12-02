---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Query Processing Architecture

<p class="sub">One query Lambda function orchestrates every step of a question.</p>

<div class="awsw"><AwsArch focus="query" /></div>

<!--
I now have a searchable index and a way to keep it current. The next problem is how to use it to answer a question while an engineer waits.

*(Point to the highlighted top row.)* The question arrives from the Backstage backend plugin, through API Gateway, at one query Lambda function. That function is the orchestrator. Every step that follows is a call it makes, not a separate service, which keeps the whole question path in one place we can test and trace.

It keeps its state in DynamoDB: the content pause, the freshness marker, the spend stop, the daily count and the conversation session. It queries the S3 Vectors index directly, with a hybrid query; it does not go through the Knowledge Base at query time. And it writes an audit record to CloudWatch before it answers.

Count the model operations, because a single question makes more of them than the diagram's one arrow suggests. In the normal case there are four. The configured embedding model embeds the question. The configured generation model writes the draft through Converse, with a guardrail attached. A second guardrail checks grounding through ApplyGuardrail. A separate Converse call checks whether the draft is a real answer. A follow-up can add a rewrite call before the search.

**If useful:** Two parts are not drawn. An exact-identifier lookup in DynamoDB fills a "related pages" list and never changes the answer. And a reranker is supported but switched off by default. The order of these calls matters, which is why the next slide is a sequence.

**Reference (not spoken):**
- The follow-up rewrite runs on the non-answer check model setting (`nonAnswerCheckModelArn`), falling back to `modelArn`. Both are EU inference profiles.
- Per-question counts by case: appendix A7. The daily question limit counts one unit per question, however many calls it makes.
- Likely question: "Why not the Knowledge Base Retrieve API at query time?" Bedrock Knowledge Bases offer no hybrid search type on an S3 Vectors store, so the Lambda calls `QueryVectors` itself (D-180, D-235).
- Sources: src/modules/router/router.ts:92-142; src/compose.ts:69-130; src/implementations/s3vectors/hybrid-retrieval.ts:31, 52-58; src/implementations/bedrock/converse-generation.ts:163-207; contracts/query-settings.ts:200.
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Query Lambda: Internal Architecture

<p class="sub">Application modules use interfaces; compose.ts supplies AWS implementations.</p>

<div class="qarch">
  <div class="qedge"><b>API Gateway</b><span>HTTP request / response</span></div>
  <div class="qarrow">→</div>
  <div class="qmodule"><b>Handler</b><span>Request, response, audit and feedback</span></div>
  <div class="qarrow">→</div>
  <div class="qmodule"><b>Router</b><span>Controls and answer orchestration</span></div>
  <div class="qarrow">→</div>
  <div class="qmodule"><b>AnswerPolicy</b><span>Citations, grounding, refusal</span></div>
</div>
<div class="qarch lower">
  <div class="qmodule"><b>Conversation</b><span>Open and record turns</span></div>
  <div class="qmodule"><b>Generation</b><span>Rewrite, retrieve, prompt, generate</span></div>
  <div class="qmodule boundary"><b>Interfaces</b><span>Services required by the modules</span></div>
  <div class="qmodule aws"><b>AWS implementations</b><span>DynamoDB · S3 Vectors · Bedrock · CloudWatch</span></div>
</div>
<p class="cap center mt-m">Component relationships, not execution order. <span class="mono">compose.ts</span> connects the implementations; tests can supply fakes.</p>

<style>
.qarch { display:flex; align-items:stretch; gap:10px; margin-top:22px; }
.qarch.lower { margin-top:22px; }
.qedge,.qmodule { flex:1; display:grid; align-content:center; gap:7px; padding:12px; border:2px solid var(--blue); border-radius:8px; }
.qedge { border-color:var(--slate); } .qmodule.boundary { border-style:dashed; } .qmodule.aws { background:var(--tint-blue); }
.qmodule b,.qedge b { font-size:20px; } .qmodule span,.qedge span { font-size:17px; line-height:1.25; }
.qarrow { align-self:center; color:var(--blue); font-size:24px; }
</style>

<!--
The query Lambda contains the application modules in one deployed function. The handler receives requests, handles feedback and writes audit records. The router checks controls and coordinates the answer. It uses the conversation service, generation and the answer policy.

The modules depend on interfaces. compose.ts supplies the DynamoDB, S3 Vectors, Bedrock and CloudWatch implementations. The same router can receive fake implementations in tests. This diagram shows responsibilities and dependency boundaries; the next diagram shows execution order.

**Reference (not spoken):**
- Sources: src/compose.ts; src/modules/serving/handler.ts; src/modules/router/router.ts; src/modules/interfaces/; src/modules/answering/answer-policy.ts.
-->

---
layout: default
clicks: 3
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Question Answering Sequence

<p class="sub">Conditional checks can refuse, return an error or let the request continue.</p>

<div class="seqw"><QuerySeq :step="$clicks" /></div>

<style>.seqw { width: 900px; margin: -4px auto 0; }</style>

<!--
This is one answered question, in order. Every arrow starts at the query Lambda, and each one carries what comes back.

The Backstage backend posts the question. The Lambda first reads DynamoDB: is answering paused, how fresh is the index, is the spend stop set, and is there room under the daily limit?

[click] Retrieval. If this is a follow-up, one Converse call rewrites it into a standalone question; that arrow is dashed because it happens only for follow-ups. The question is embedded with Titan V2. Then a hybrid query on S3 Vectors returns up to 12 passages, with deprecated pages excluded.

[click] Generation. One Converse call to Haiku 4.5, with the guardrail attached. It screens the question on the way in and masks sensitive data in the draft on the way out.

[click] Validation and reply. A citation check in plain code. A grounding check through ApplyGuardrail, which needs a score of at least 0.7. A non-answer check, which is another Converse call. Then the audit record, and only then the reply: the answer with its citations and the index freshness, or a refusal.

The audit step is a deliberate trade-off. If the audit write fails, the caller gets an error and no answer. We chose never to return an answer we cannot account for, and the cost is that an audit outage becomes an answering outage.

**If useful:** This is the normal path, not what every request does. The pause, the spend stop and the daily limit can stop the request before any model is called. A stale index does not stop it; the answer reports the index age instead. A guardrail block, a missing citation or a low grounding score each end it with a refusal. The non-answer check is the one step that fails open: if it is unavailable, the answer goes back and the audit record notes the outage. The follow-up rewrite runs without a guardrail, which I return to under security.

**Reference (not spoken):**
- Timing: the Lambda has 25 s in total, with 4 s kept back for the audit write. A request that runs out of time returns 504, and its turn is not saved (D-246).
- Exit codes: pause 503; spend stop or daily limit 429; refusal 200 with `refused: true`; grounding or audit unavailable 502.
- Sources: src/modules/router/router.ts:85-130; src/implementations/bedrock/converse-generation.ts:121-229, 272-284; src/modules/answering/answer-policy.ts:53-90; src/modules/serving/handler.ts:197, 361-362; src/implementations/serving/lambda-handler.ts:68, 166; infra/constructs/query-api-construct.ts:103; D-246.
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Query API Contract

<p class="sub">Backstage and an MCP gateway use the same query interface. Citations, freshness and trace data return with every answer.</p>

<div class="cols c2 contract">
  <div>
    <div class="k a">POST /query</div>
<div class="codebox mono contract-code">{<br>&nbsp;&nbsp;"text": "Who owns communications?"<br>}<br><br>x-rag-session-id: [previous session]<br>optional: x-rag-shared-secret, x-rag-user</div>
  </div>
  <div>
    <div class="k i">200 response, illustrative schema</div>
<div class="codebox mono contract-code">{<br>&nbsp;&nbsp;"answer": "The incident commander…",<br>&nbsp;&nbsp;"citations": [{ "snippet": "…", "title": "Incident…",<br>&nbsp;&nbsp;&nbsp;&nbsp;"sourceUri": "https://example.org/…" }],<br>&nbsp;&nbsp;"refused": false, "related": [],<br>&nbsp;&nbsp;"sessionId": "…", "traceId": "…",<br>&nbsp;&nbsp;"index": { "updatedAt": null, "stale": true,<br>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;"partial": false }<br>}</div>
  </div>
</div>

<p class="note mt-s">Illustrative values. Development reports unknown age as stale. Refusals return 200; routed errors include a trace ID and error kind.</p>

<style>.contract { gap: 28px; } .contract .codebox { font-size: 17px; line-height: 1.33; min-height: 190px; } .contract-code { white-space: normal; }</style>

<!--
The query API is the seam between consumers and the answer path. A caller sends a question. It can send the session identifier from the prior answer to ask a follow-up. In secret-header mode, the backend also sends the shared secret and the user identity needed to bind that session.

The response includes the answer, its citations, a refusal flag, the next session, a trace identifier and the index status. The trace identifier links a user-visible response to the audit record. The freshness fields distinguish a known old index, an unknown age and a partial source.

Related pages are a separate list. They come from exact lookup and are links, never evidence for the generated answer. A valid refusal has a 200 response with `refused: true`. A typed error carries its trace ID and, when freshness was read, the index status.

**Reference (not spoken):**
- Request parsing lives at the Lambda edge. There is no separate query request contract file.
- Sources: contracts/query-response.contract.json; src/modules/serving/handler.ts; src/implementations/serving/lambda-handler.ts; frontend/packages/backstage-plugin-rag/src/chat/client.ts.
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Semantic Search: Matching by Meaning

<p class="sub">Search by meaning can match “communications” in a question with “comms” in a document.</p>

<div class="cols c2 sem mid">
  <div>
    <div class="k a">Question</div>
    <div class="quote a big-q">Who owns the <span class="hlb">communications</span>?</div>
  </div>
  <div>
    <div class="k i">Retrieved passage · Incident Response Runbook (excerpt)</div>
    <div class="esc big-q">The IC owns <span class="hl">comms</span>; engineers own the fix.</div>
  </div>
</div>

<p class="mt-l body center">Different terms, related meaning. Up to <b>12 passages</b> go forward to the next step.</p>

<div class="cols c2 mt-l provenance">
  <div class="panel a"><div class="k a">Recorded result</div><p>Current hybrid search, which combines meaning and keywords. It retrieved and cited this passage.</p></div>
  <div class="panel"><div class="k">Not shown here</div><p>A semantic-only run of this question. The recording illustrates what matching by meaning contributes.</p></div>
</div>

<style>
.sem { gap: 28px; }
.big-q { font-size: 26px; font-weight: 700; padding: 14px 16px; }
.provenance p { font-size: 19px; }
</style>

<!--
The question says "communications". The passage in the runbook says "comms". A plain keyword match would not connect those two words. Matching by meaning can, because the embeddings of the two phrasings point in similar directions.

The system takes up to the 12 nearest passages forward to the next step. It can be fewer: filters or a small corpus can leave fewer candidates.

*(Point to the two panels at the bottom.)* The recording behind this slide comes from the current system, which uses hybrid search: meaning and keywords together. Hybrid search retrieved and cited this passage. So the slide illustrates what matching by meaning contributes to that result; it is not a semantic-only run, and I cannot tell you which half of the hybrid query ranked it. The measured comparison of the two methods comes in a few slides.

This is a retrieved passage, not an answer. Nothing has been generated yet.

One page that was close to this question did not come back, on purpose.

**If useful:**
- "Up to 12" is the configured `numberOfResults`. The deprecated filter is part of the same query, not a later step.

**Reference (not spoken):**
- Hybrid is the only retriever now (D-235); semantic-only search was removed from the code after the comparison.
- Sources: .claude/reports/dev-answers-2026-11-30/q-comms-21.json (trace 9ff10618); src/implementations/s3vectors/hybrid-retrieval.ts:31, 55; D-235.
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Excluding Deprecated Documents

<p class="sub">Pages marked deprecated are excluded from search; outdated pages that nobody marks are not.</p>

<div class="cols c2 wd">
  <div class="card keep">
    <div class="k i">Kept</div>
    <b>Incident Response Runbook</b>
    <p>Owner: SRE · current page</p>
    <p class="ok">eligible for retrieval</p>
  </div>
  <div class="card drop">
    <div class="k r">Excluded</div>
    <b>Incident Response Runbook (LEGACY)</b>
    <p>“Page the Operations Duty Manager by phone” · edited later</p>
    <p class="no">filtered: <span class="mono">deprecated = true</span></p>
  </div>
</div>

<div class="warn mt-l">The legacy page was edited more recently, so recency alone would pick the wrong page. An outdated page that nobody marks remains eligible for retrieval: there is no other conflict detection.</div>

<style>
.wd { gap: 24px; }
.card { border: 2.5px solid var(--green); border-radius: 10px; padding: 12px 16px; display: grid; gap: 4px; font-size: 22px; }
.card p { font-size: 19px; }
.card.drop { border-color: var(--amber); border-style: dashed; }
</style>

<!--
The sample corpus contains two incident runbooks. The current one, owned by SRE. And a legacy one, which says Platform Operations owned incident response and that you page the Operations Duty Manager by phone. Both are close in meaning to our question.

The legacy page is marked deprecated in its front matter, so its metadata carries deprecated equals true, and every search filters it out. In the recorded run, none of the retrieved passages came from it.

The amber line is the important part. The legacy page was edited more recently, after it was superseded, so preferring the newest page would pick the wrong one. The filter works only because someone marked the page. An outdated page that nobody marks remains eligible for retrieval, and the system has no other way to detect conflicting documents.

Matching by meaning handles different words for the same idea well. It is weaker when the question hinges on one exact string.

**If useful:**
- The flag comes from GitLab front matter or a Confluence label (slide 17). Marking a page takes effect only after the next sync and indexing complete.

**Reference (not spoken):**
- Likely question: "What happens when two current pages disagree?" Both can be retrieved and cited; nothing detects the conflict. It is listed under limitations as a gap.
- Sources: src/implementations/s3vectors/hybrid-retrieval.ts:57; sample-corpus/runbooks/incident-response-legacy.md; recorded run q-escalation-21 (no passage from the legacy page).
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Why Exact Identifiers Need Keyword Search

<p class="sub">Semantic similarity can rank a page containing an exact identifier below less relevant passages.</p>

<p class="body"><b>Exact identifier:</b> a string that must match exactly, such as a ticket key, an error code or a port number.</p>

<div class="cols ranking mt-l mid">
  <div class="quote a big-q">“What does <span class="hlb">IDN-388</span> change?”</div>
  <div>
    <div class="ranks">
      <span>1</span><span>2</span><span>3</span><span>4</span><span>5</span><span>6</span><span>7</span><span>8</span><span>9</span><span class="hit">10</span><span>11</span><span>12</span>
    </div>
    <p class="note mt-s">The page that contains IDN-388 came back at position <b>10</b> of 12.</p>
  </div>
</div>

<p class="cap mt-l">Semantic-only ranking, measured in the retrieval comparison before semantic-only search was removed.</p>

<style>
.ranking { grid-template-columns: 0.9fr 1.3fr; gap: 26px; }
.big-q { font-size: 26px; font-weight: 700; padding: 14px 16px; }
.ranks { display: grid; grid-template-columns: repeat(12, 1fr); gap: 5px; }
.ranks span { border: 2px solid var(--line); border-radius: 6px; text-align: center; padding: 10px 0; font-size: 19px; font-weight: 700; color: var(--muted); }
.ranks span.hit { border: 3px solid var(--amber); color: var(--amber); background: var(--tint-amber); }
</style>

<!--
Engineering documentation is full of exact identifiers: ticket keys like IDN-388, error codes, port numbers, script names. When someone asks about one, they want the page that contains exactly that string.

Search by meaning is not designed to guarantee exact matches. An embedding model can represent an identifier, but the identifier carries little meaning of its own, so its vector need not sit close to the page that mentions it.

We measured this. For "What does IDN-388 change?", semantic-only search returned the page that contains IDN-388 at position 10 of 12. It was retrieved, but well below less relevant passages.

That is a measured ranking from the comparison we ran before semantic-only search was removed. It tells us where the page landed, not why the model placed it there.

Keyword search is built for exact strings, and S3 Vectors can now run both kinds of search in one query.

**If useful:**
- Across all 8 identifier questions, semantic-only search ranked the expected page first for 4; hybrid did so for 5 (slide 38).

**Reference (not spoken):**
- Case ce2 in the evaluation set. One deterministic retrieval run, no answer generated.
- Sources: eval/evaluation_set.json:28 (case ce2); .claude/reports/retrieval-ab-2026-11-26.md; D-180.
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Hybrid Search in Amazon S3 Vectors

<p class="sub">Two rankings, one by meaning and one by keywords, are fused into one list in a single query.</p>

<div class="rrf">
  <div class="rl"><div class="k a">Semantic ranking</div><ol><li>Page A</li><li>Page C</li><li>Page B</li><li>Page D</li></ol></div>
  <div class="rl"><div class="k">Keyword ranking (BM25)</div><ol><li>Page B <span class="note">“IDN-388”</span></li><li>Page A</li><li>Page D</li><li>Page C</li></ol></div>
  <div class="rf"><b>Reciprocal rank fusion</b><span>each list adds 1 ÷ (k + rank)</span><span>done by S3 Vectors; we set no weights</span></div>
  <div class="rl out"><div class="k a">Combined ranking</div><ol><li>Page A</li><li>Page B</li><li>Page C</li><li>Page D</li></ol></div>
</div>
<p class="cap center mt-s">Illustrative rankings; C and D tie under RRF. Their shown order is arbitrary.</p>

<p class="note mt-s">Optional Bedrock Rerank scores only the retrieved passages against the search question. Its order sets their prompt numbers.</p>
<p class="note">Default path with reranking off: the prompt takes up to 12 passages in hybrid rank order.</p>
<div class="panel a mt-s"><b>Decision rule:</b> adopt hybrid retrieval unless the automated judges rank it lower.</div>

<style>
.rrf { display: grid; grid-template-columns: 1fr 1fr 1.1fr 1fr; gap: 16px; align-items: center; margin-top: 6px; }
.rl { border: 2px solid var(--slate); border-radius: 10px; padding: 8px 12px; background: var(--card); }
.rl.out { border: 2.5px solid var(--blue); background: var(--tint-blue); }
.rl ol { margin: 4px 0 0; padding-left: 1.4em; }
.rl li { font-size: 19px; font-weight: 600; margin: 1px 0; }
.rl .note { font-size: 15px; }
.rf { border: 2.5px dashed var(--blue); border-radius: 10px; padding: 12px; text-align: center; display: grid; gap: 4px; }
.rf b { font-size: 20px; } .rf span { font-size: 16px; color: var(--muted); }
</style>

<!--
Hybrid retrieval runs both kinds of search in one query and fuses the results.

It produces two rankings. One ranks passages by meaning, as we have seen. The other uses BM25, a standard formula that ranks documents by the words they contain, weighting rare words more; a page that contains "IDN-388" ranks high for a question about IDN-388.

S3 Vectors combines the two with reciprocal rank fusion. *(Point to page B.)* Follow page B: it is only third by meaning, but first by keyword, because it contains the exact identifier. Each list gives a page one divided by a constant plus its rank, and the scores add up. So page B rises to second, while page A, high in both lists, stays first. These rankings are illustrative, not experiment output.

The fusion happens inside S3 Vectors. We set no weights; our code reads the fused score. That is a deliberate simplicity choice, and also a limit: we cannot tune the balance between the two halves.

Before we measured anything, I set the decision rule on the slide: adopt hybrid retrieval unless the automated judges rank it lower.

**If useful:** The default retrieval depth is 12. The optional `rerankerModelArn` selects the model for a Bedrock Rerank call in eu-central-1. The Lambda sends the search question and retrieved passage texts and requests all candidates back. It numbers passages in returned order. A search that misses the right passage gives the reranker no opportunity to promote it. A failed call or empty ranking stops the request. To evaluate reranking, hold the candidate set fixed and compare answer quality, latency and cost with reranking on and off. While the keyword index is still building, the query falls back to meaning only. The audit record marks this as `hybridFallback`.

**Reference (not spoken):**
- Keyword search runs on the Knowledge Base's chunk text field with the default analyser; no re-embedding was needed (D-180).
- Likely question: "Why not tune the weights?" The S3 Vectors hybrid query exposes no weights; a reranker is the supported lever, and it is off until the company set can measure it.
- Sources: src/implementations/s3vectors/hybrid-retrieval.ts:1-8, 53-71, 125; D-180 (AWS hybrid search announcement and user guide cited there).
- Reranking: src/implementations/bedrock/converse-generation.ts:149-205; contracts/query-settings.ts:199-200; contracts/runtime-constants.ts:5-8.
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Semantic vs Hybrid Search: Results

<p class="sub">Hybrid ranked the expected page first for one more identifier question; the top-12 hit rate did not change.</p>

<div class="cols c2 hyb">
  <div>
    <div class="k a">Retrieval ranking · 8 exact-identifier questions</div>
    <div class="brow"><span>Semantic only</span><div class="bar base" style="width:50%"></div><b>4 / 8</b></div>
    <div class="brow"><span>Hybrid</span><div class="bar" style="width:62.5%"></div><b>5 / 8</b></div>
    <p class="note">ranked first</p>
    <p class="mt-s hybn">IDN-388: rank <b>10 → 2</b><br>Expected page in the top 12: <b>25 / 25</b> for both</p>
  </div>
  <div>
    <div class="k a">Answer evaluation · automated judges, two runs</div>
    <table class="t tight">
    <thead><tr><th>Metric</th><th class="num">Semantic</th><th class="num">Hybrid</th></tr></thead>
    <tbody>
    <tr><td>Relevance</td><td class="num">1.000</td><td class="num">1.000</td></tr>
    <tr><td>Correctness, factual</td><td class="num">0.929</td><td class="num">0.933</td></tr>
    <tr><td>Faithfulness, factual</td><td class="num">1.000</td><td class="num">0.983</td></tr>
    </tbody>
    </table>
  </div>
</div>

<div class="tradeoff mt-s"><b>Faithfulness:</b> semantic-only averages 14 answered cases; hybrid averages 15. Case c4 fails today's rule in both paths.</div>
<p class="cap mt-s">A modest improvement on a small sample of invented pages; preliminary automated evaluation.</p>

<style>
.hyb { gap: 36px; }
.brow { display: grid; grid-template-columns: 140px 1fr 70px; align-items: center; gap: 10px; margin-top: 10px; font-size: 20px; }
.brow b { font-size: 22px; }
.hybn { font-size: 21px; }
.tradeoff { font-size: 18px; border: 2px solid var(--amber); border-radius: 8px; padding: 6px 12px; background: var(--tint-amber); }
</style>

<div class="src">Sample corpus, development account · retrieval comparison and AgentCore judges</div>

<!--
*(Pause and let the audience read both halves before the conclusion.)*

This slide holds two different kinds of evidence, and they answer different questions.

On the left is retrieval ranking. Of the 8 exact-identifier questions, semantic-only search ranked the expected page first for 4; hybrid ranked it first for 5. IDN-388 moved from position 10 to position 2. Across all 25 cases with an expected page, that page appeared somewhere in the top 12 for both methods, every time. So hybrid improved the ordering for identifiers. It did not find anything semantic search had missed entirely.

On the right is answer evaluation: the cases answered end to end, two runs each, and scored by automated judges. Relevance was identical. Correctness and faithfulness are the means for the 15 factual cases, and they need one detail to read correctly: the judges score only answered cases. A refusal gets no score. *(Point to 0.983.)* Hybrid answered all 15 factual cases; 14 scored 1.0 and one scored 0.75, and 14.75 divided by 15 is 0.983. Semantic-only refused that case, so its 1.000 is the mean of the 14 it answered.

So the fall is one case. Semantic-only search refused it on both runs; hybrid answered it correctly, with a small inference the judge scored 0.75. My rule said "unless the judges rank it lower", and on faithfulness they did, by that one case. I had set no numerical tolerance in advance, so I made a judgement: a correct answer with a small inference is better than a refusal. I adopted hybrid retrieval on that basis.

Today's evaluation rule makes the same point from another side. With the judges on, a faithfulness score of 0.75 or below fails a case, and a refusal of an answerable case fails it too. So that case fails under either method. Adopting hybrid was an architectural decision between two retrievers; it did not accept that answer as passing.

What this establishes is modest: better ordering for identifier questions on a small set of invented pages. It is preliminary automated evaluation, not evidence that production answers will be better, and it needs repeating on company documents.

The ranked passages are ready. The next decision is whether to answer from them, or let the system search again.

**If useful:** These correctness numbers are judge scores, reported only. They are not the correctness and completeness acceptance criteria I ask for at the end; today no case fails on correctness.

**Reference (not spoken):**
- Retrieval comparison: one deterministic run per method, no answer generated. "Top 12" means the expected page is the source of any of the up to 12 retrieved passages: a hit rate at 12, not recall in the strict sense, because each case has one expected page.
- Answer comparison: live `/query`, two runs per case, AgentCore judges (D-180). The single case is c4. Judge means come from `aggregate` in eval/scoring.py: per category, over answered cases only (a refusal has no judge score). Factual faithfulness 0.983 = (14 x 1.0 + 0.75) / 15. How the two runs were combined is not recorded; the figure is the same if c4 scored 0.75 in both.
- Under today's rule (FAITHFULNESS_FAILS_AT = 0.75, eval/scoring.py:24) c4 fails with hybrid (0.75 is "0.75 or lower") and with semantic-only (refused an answerable case).
- 25 cases = the 28 in the set minus the 3 refusal cases. EVAL-04: 2 cases (ce1, ce4) may have been reworded after the run, because they were weak.
- Sources: .claude/reports/retrieval-ab-2026-11-26.md:5-13; D-180 (docs/decision-log.md:2192); eval/evaluation_set.json; scripts/retrieval-ab.ts at commit da43054^ (removed by D-235).
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Why Single-Pass Retrieval?

<p class="sub">Each question uses at most one retrieval pass, limiting the retrieval work per question.</p>
<img class="slide-animation" src="/animations/no-agent-loop.gif" alt="" aria-hidden="true">

<PassVsLoop />

<div class="cols c2 mt-m sp">
  <div class="panel a">
    <div class="k a">Why a single pass</div>
    <ul>
      <li><b>Managed agentic retrieval:</b> needs a Managed Knowledge Base (closed); its guardrails can only block, which breaks masking</li>
      <li><b>Any iterative loop:</b> variable cost per question; a harder answer gate</li>
      <li><b>Evidence:</b> none yet that multi-part questions fail</li>
    </ul>
  </div>
  <div class="panel">
    <div class="k">Reopen when</div>
    <p>Multi-part questions fail in the evaluation set. A new ADR must keep the single answer gate, the question limit, masking and EU residency.</p>
  </div>
</div>

<style>
.sp li, .sp p { font-size: 18px; } .sp li { margin: 2px 0; }
.sp ul { margin-top: 2px; }
</style>

<!--
The next decision is whether to answer from the passages we have, or let the model reason about them and search again, possibly several times. That second approach is an agent loop.

We chose at most one retrieval pass per question. That does not mean every question runs the same steps: a follow-up adds a rewrite, a refusal can end the request early, and the checks run only on a draft. It means we never search a second time.

The reasons fall into two groups. Two are specific to Bedrock's managed agentic retrieval: it needs a Managed Knowledge Base, which is closed because we own the store, and its guardrails can only block a response, not mask personal data, which our design depends on. Those would not apply to a loop we built ourselves. The general reasons apply to any loop: cost per question becomes variable, because the number of steps depends on the question, and keeping one answer gate is harder when the model can search again. And we have no evidence yet that our users' questions need it.

If multi-part or multi-hop questions fail in the evaluation set, we write a new ADR, and whatever it proposes must keep the single answer gate, the question limit, masking and EU residency.

With one pass, I can optionally reorder the retrieved passages before I build the prompt.

**If useful:** A single retrieval pass is not a single model call. A first question that is answered makes an embedding call, two Converse calls and one grounding check; a follow-up adds the rewrite.

**Reference (not spoken):**
- Likely question: "Isn't the payment question multi-hop?" It needs facts from several pages. One pass can retrieve several pages at once, as the escalation demo does. Whether it does so reliably on company documents is exactly what the evaluation set has to show; 2 multi-hop cases exist today.
- Sources: D-142 (docs/decision-log.md:1843-1847); D-148. Requests per question: appendix A7.
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Retrieval and Optional Reranking

<p class="sub">A reranker can reorder retrieved passages; it cannot recover a passage that retrieval missed.</p>

<div class="flow mt-l">
  <div class="st"><b>Hybrid retrieval</b>Returns candidate passages</div><div class="ar"></div>
  <div class="st a"><b>Optional reranker</b>Scores candidates against the question</div><div class="ar"></div>
  <div class="st"><b>Prompt</b>Uses the resulting passages as evidence</div>
</div>

<div class="cols c2 mt-l">
  <div class="panel"><b>Current default</b><p>Reranking is disabled unless a reranker model is configured.</p></div>
  <div class="panel a"><b>Evaluation needed</b><p>Compare answer quality, latency and cost on representative company cases.</p></div>
</div>

<!--
I can add a reranking step after hybrid retrieval. It scores the candidates against the question and changes their order before the application builds the prompt.

The reranker can only work with passages retrieved in the first place. If retrieval misses a relevant passage, reranking cannot bring it back. The step is disabled by default and turns on when a reranker model is configured. I have not established its benefit on company documentation. Evaluation needs to compare quality, latency and cost.

Next I build the prompt from the passages that remain.

**Reference (not spoken):**
- Sources: contracts/query-settings.ts; src/implementations/bedrock/converse-generation.ts; docs/system/architecture.md.
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Building the Prompt from Retrieved Evidence

<p class="sub">Converse receives the instruction, history, retrieved evidence and original question.</p>

<div class="prompt">
  <div class="k">System instruction (quoted)</div>
  <div class="pbox">Use only the numbered passages you are given. After each statement, cite the passage it comes from … If the passages do not answer the question, say so and cite nothing.</div>
  <div class="k mt-s">After earlier turns: current user message · illustrative numbering</div>
  <pre class="pbox mono">Passages:
[1] Incident Response Runbook
<span class="hl">The IC owns comms; engineers own the fix.</span> …
[2] …
Question: Who owns the communications?</pre>
</div>

<div class="cols c2 mt-m aug">
  <div class="panel"><p>Each entry contains a number, optional title and text. The citation retains the source link.</p></div>
  <div class="warn">The input guardrail screens the question. Retrieved passages enter as plain text.</div>
</div>

<style>
.pbox { border: 2px solid var(--blue); border-radius: 8px; padding: 5px 14px; font-size: 20px; background: var(--card); }
.pbox.mono { white-space: pre-wrap; font-size: 17px; margin: 0; }
.aug p { font-size: 20px; }
.aug .warn { font-size: 20px; }
</style>

<!--
Augmentation is the least glamorous step and one of the most important. It is where retrieval meets the model.

The system instruction is short, and I have quoted it. It tells the model to use only the numbered passages, to cite the passage after each statement, and, if the passages do not answer the question, to say so and cite nothing.

Earlier answered turns appear as pairs of user and assistant messages, oldest first. The current user message lists passages in retrieval order or the optional rerank order, then the original question. Each number identifies a passage in this prompt. The numbering here is illustrative. The Lambda maps a valid number back to its passage and returns the stored source link when available.

Two consequences. First, the model is never retrained on our documentation. When a page changes, the next successful sync and indexing make the new content available, and answers can use it from then on.

Second, the instruction states an intent; it does not guarantee behaviour. A model can still go beyond the passages, which is why validation follows. *(Point to the amber note.)* And the passages enter the prompt as context without any screening. Whatever a page says, the model reads, which matters under security.

The prompt goes to one model, through one API, and both were decisions.

**If useful:**
- Passage numbers run from 1 to the number retrieved; a marker outside that range refuses the whole draft (slide 44).
- The prompt builder includes each returned passage in full. It neither removes duplicates nor joins adjacent chunks. It applies no input token budget or truncation. The default 800-token limit applies to the generated answer.
- After generation, the answer policy removes identical cited texts before sending evidence to grounding.

**Reference (not spoken):**
- Likely question: "Why not mark retrieved text as untrusted in the prompt?" It is one of the injection options on slide 52; none is evaluated yet (SEC-02).
- Sources: src/implementations/bedrock/converse-generation.ts (answer, historyMessages, passagesPrompt, userContent); src/modules/answering/answer-policy.ts (finalise); contracts/query-settings.ts (generationMaxTokens).
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Answer Generation with Amazon Bedrock

<p class="sub">Search, prompt, sessions and validation moved into our own code.</p>

<div class="own">
  <div class="ob old">
    <div class="k">Before · managed path <span class="no">removed</span></div>
    <div class="row"><span class="app">Application</span><span class="arw">→</span><span class="svc"><b>RetrieveAndGenerate</b>search · prompt · sessions · model call</span></div>
  </div>
  <div class="ob new">
    <div class="k a">Now · direct model call <span class="ok">current</span></div>
    <div class="row"><span class="app mine"><b>Query Lambda</b>hybrid search · numbered prompt · sessions in DynamoDB · validation</span><span class="arw">→</span><span class="svc"><b>Converse</b>model call only</span></div>
  </div>
</div>

<div class="cols c2 mt-m genm">
  <p><b>Why:</b> the managed call cannot use hybrid search on S3 Vectors <span class="basis c">constraint</span>. It also removed about 700 lines and a second store of personal data (D-203).</p>
  <p><b>Model:</b> Claude Haiku 4.5 through an EU inference profile; temperature 0.2, at most 800 tokens. Chosen for EU availability, not compared <span class="basis j">availability</span></p>
</div>

<style>
.own { display: grid; gap: 14px; }
.ob { border-radius: 12px; padding: 10px 14px; }
.ob.old { border: 2px dashed var(--slate); }
.ob.new { border: 2.5px solid var(--blue); background: var(--tint-blue); }
.row { display: grid; grid-template-columns: 1.5fr 40px 1.2fr; align-items: center; gap: 8px; margin-top: 6px; }
.old .row { grid-template-columns: 0.7fr 40px 2fr; }
.app, .svc { border: 2px solid var(--slate); border-radius: 8px; padding: 8px 12px; font-size: 18px; background: var(--card); display: grid; }
.app b, .svc b { font-size: 21px; }
.app.mine { border-color: var(--blue); }
.arw { font-size: 28px; font-weight: 700; text-align: center; color: var(--blue); }
.genm p { font-size: 18px; }
</style>

<!--
Two decisions sit in the generation step: the API and the model.

The requirement was hybrid search. Bedrock offers a managed call, RetrieveAndGenerate, that searches, builds the prompt, keeps the conversation and calls the model in one step. *(Point to the two rows.)* That is the top row. Its search cannot run hybrid queries on S3 Vectors, so once we wanted hybrid search, we had to search ourselves. That is the bottom row: our query Lambda owns the search, the numbered prompt, the sessions in DynamoDB and the validation, and Bedrock runs only the model, through Converse.

The deciding criterion was that constraint. The accepted trade-off is ownership: more of the answer path is our code to maintain. In return, removing the managed path took out about 700 lines, one IAM permission and a second store of personal data whose retention we had not verified.

The model is Claude Haiku 4.5, through an EU inference profile, at temperature 0.2 and at most 800 output tokens. I chose it because it is active in the EU; Sonnet 4.5 is marked Legacy there and Bedrock refuses it. That is an availability decision, not a measured comparison, and production should choose its model by measurement.

Models are configuration, not code, and the build refuses any inference profile outside the EU.

A guardrail is attached to that call, and it is one of several safeguards along the request.

**If useful:** The change happened in steps. Converse started as an experiment beside the managed path, hybrid search then became the default, and finally the managed path was removed.

**Reference (not spoken):**
- Temperature 0.2 and 800 tokens are configured values, not tuned ones.
- Sources: D-100; D-180; D-203 (docs/decision-log.md:2343-2347); D-235; D-45 and its amendment (docs/decision-log.md:882-892); contracts/query-settings.ts:197-198; infra/config.ts:80-92 (assertEuModelArn).
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Conversation and Session Management

<p class="sub">The service keeps 3 turns for 24 hours. Only secret-header mode binds a follow-up session to a user.</p>

<div class="session-rows">
  <div class="session-label">First question</div><div class="session-box">Caller<br><span>No session ID</span></div><div class="session-arr">→</div><div class="session-box">Query Lambda<br><span>Open new session</span></div><div class="session-arr">→</div><div class="session-box">ConversationTable<br><span>Save after answer policy</span></div><div class="session-arr">→</div><div class="session-box">Caller<br><span>Receives session ID</span></div>
  <div class="session-label">Follow-up</div><div class="session-box">Caller<br><span>Sends session ID</span></div><div class="session-arr">→</div><div class="session-box">Query Lambda<br><span>Check binding when enabled</span></div><div class="session-arr">→</div><div class="session-box">ConversationTable<br><span>Read stored history</span></div><div class="session-arr">→</div><div class="session-box">Query Lambda → Bedrock<br><span>Rewrite for retrieval</span></div>
</div>

<div class="cols c2 mt-l">
  <div class="panel"><b>Default mode: <span class="mono">none</span></b><p>Anyone holding a session ID can continue that conversation.</p></div>
  <div class="panel i"><b>Secret-header mode</b><p>The server signs the session for the hashed caller. A mismatched session starts a new conversation.</p></div>
</div>

<p class="note mt-s">Read failure starts a new session. Save failure returns the answer but does not preserve the turn.</p>

<style>
.session-rows { display:grid; grid-template-columns: 1fr 1.25fr 24px 1.25fr 24px 1.4fr 24px 1.3fr; gap:8px; align-items:center; margin-top:18px; }
.session-label { font-size:19px; font-weight:700; } .session-box { border:2px solid var(--blue); border-radius:8px; padding:8px; font-size:17px; font-weight:700; line-height:1.25; } .session-box span { font-size:15px; font-weight:400; } .session-arr { color:var(--blue); font-size:22px; text-align:center; }
</style>

<!--
The first question has no session header. The router opens a conversation, reads up to 3 earlier turns and generates the answer. Only after the answer policy does it save the turn. The response carries the session identifier that the client returns in the next request.

The conversation store expires a session 24 hours after its last turn. A session read failure starts a new session. A save failure returns the completed answer but does not preserve the turn.

The access mode matters. In the default unauthenticated mode, a session identifier is not bound to a person. In secret-header mode, the service signs it for the caller hash. A token for another caller starts a new conversation.

**Reference (not spoken):**
- Sources: src/modules/conversation/conversation.ts; src/implementations/dynamo/dynamo-conversation-store.ts; src/modules/serving/session-binding.ts; ADR-0020.
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Preparing Questions for Retrieval

<p class="sub">The query Lambda uses DynamoDB history to resolve what “the communications” refers to.</p>

<div class="cols rw mid">
  <div class="conv">
    <div class="msg"><span class="k">Earlier answered turn · DynamoDB</span>What is the on-call escalation process?</div>
    <div class="msg"><span class="k a">Follow-up</span>Who owns the communications?</div>
    <div class="rwarr">↓ Bedrock Converse rewrites the follow-up</div>
    <div class="msg std"><span class="k a">Search question · illustrative rewrite</span>Who owns communications in the on-call escalation process?</div>
    <div class="rwarr">↓ Titan V2 embedding + rewritten keywords → S3 Vectors</div>
  </div>
  <div class="mapbox"><MeaningMap question /></div>
</div>

<style>
.rw { grid-template-columns: 1fr 1fr; gap: 26px; }
.conv { display: grid; gap: 8px; }
.msg { border: 2px solid var(--blue); border-radius: 10px; padding: 6px 12px; font-size: 19px; font-weight: 600; background: var(--card); }
.msg .k { display: block; margin-bottom: 2px; }
.msg.std { background: var(--tint-blue); }
.rwarr { font-size: 17px; font-weight: 600; color: var(--blue); padding-left: 10px; }
.mapbox svg { width: 100%; height: auto; }
</style>

<!--
Our running question is a follow-up. The engineer first asked "What is the on-call escalation process?", then "Who owns the communications?". On its own, the second question is ambiguous: the communications of what?

So for a follow-up, and only for a follow-up, the system first rewrites the question into one that stands alone, with one model call at temperature zero. The rewritten text drives retrieval only; it never becomes part of the answer, and the guardrail and the answer prompt still see the engineer's own words. If the rewrite fails, the system simply searches with the original question.

Then the question is embedded with the same Titan model as the passages. That is what puts it in the same space as the documents: the star lands in the incident cluster on the map.

With the question in the same space, finding the nearest passages is a geometry problem.

**If useful:** The conversation keeps the last three turns for 24 hours after the last turn. The rewrite uses those earlier turns as context.

**Reference (not spoken):**
- The rewritten text is not logged, so the standalone question on the slide is illustrative.
- The rewrite uses the non-answer check model when configured and falls back to the generation model. Both use the eu-west-1 runtime client.
- The rewrite runs without a guardrail (SEC-03). With no earlier answered turns, the Lambda skips it.
- Sources: src/implementations/bedrock/converse-generation.ts:66-69, 121-147; src/implementations/dynamo/dynamo-conversation-store.ts.
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Safeguards Across the Answering Pipeline

<p class="sub">Each safeguard acts at one point in the request; nothing screens the retrieved passages.</p>
<img class="slide-animation" src="/animations/guardrails.gif" alt="" aria-hidden="true">

<div class="flow a sg">
  <div class="st"><b>Edge</b>Shared secret, origin, size · limits</div>
  <div class="ar"></div>
  <div class="st"><b>Retrieval</b>Deprecated pages excluded</div>
  <div class="ar"></div>
  <div class="st r"><b>Prompt</b>Passages enter unscreened</div>
  <div class="ar"></div>
  <div class="st a"><b>Model call</b>In: filters · Out: masking configured, not proven live</div>
  <div class="ar"></div>
  <div class="st a"><b>Answer policy</b>Citations · grounding · non-answer</div>
  <div class="ar"></div>
  <div class="st"><b>Audit</b>Record, or no answer</div>
</div>

<div class="cols c3 mt-l sgk">
  <div class="panel"><div class="k">Prevent</div><p>Edge checks, question filters, configured masking and answer policy</p></div>
  <div class="panel"><div class="k">Investigate</div><p>Audit records and citations: they explain an answer, they do not stop one</p></div>
  <div class="panel r"><div class="k r">Not covered</div><p>Instructions inside retrieved passages; names, emails and phone numbers are not masked</p></div>
</div>

<style>
.sg .st { font-size: 16.5px; padding: 8px 9px; } .sg .st b { font-size: 18px; } .sg .ar { flex-basis: 22px; font-size: 20px; }
.sgk p { font-size: 19px; }
</style>

<!--
A safeguard is only as good as the point where it acts, so the slide puts each one in its place along the request.

At the edge, the API checks the shared secret when that mode is on, the origin, the size of the request, and the limits. At retrieval, the deprecated filter excludes withdrawn pages.

At the model call, the guardrail acts twice. On the way in, it screens the question: content filters for harmful content, and a prompt-attack filter for attempts to override the instructions. A block returns a fixed message, and the model never sees the question. On the way out, it is configured to mask six types of sensitive data in the draft: addresses, passwords, AWS access keys, AWS secret keys, card numbers and UK National Insurance numbers.

After the model, the answer policy runs its checks, and the audit record is written before any answer leaves.

*(Point to the amber prompt box.)* The gap is at the prompt: retrieved passages enter it unscreened. Screening them could also block fair questions, for example about runbooks that contain contact details. That is a likely trade-off, not a measured one, and I come back to the gap under security.

The bottom row sorts these by what they do. Most prevent. Audit records and citations help us investigate; they do not stop a bad answer. And two things are not covered: instructions hidden inside retrieved passages, and names, emails and phone numbers, which are deliberately not masked because "who do I call?" is a fair question for a runbook.

Which guardrail policies to use was partly settled by experiment.

**If useful:** Masking is configured but not yet shown working live. The one live masking test was refused by the grounding check, with a score of 0.47, before masking could be observed in an answer.

**Reference (not spoken):**
- Settings: appendix A2.
- Sources: src/implementations/serving/lambda-handler.ts:114-132; src/implementations/s3vectors/hybrid-retrieval.ts:57; infra/constructs/query-guardrails.ts:17-28, 108-120; src/implementations/bedrock/converse-generation.ts:173, 279-283; D-118; D-125; docs/archive/live-proof-2026-11-26.md (masking check, 0.47).
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Selecting Bedrock Guardrail Policies

<p class="sub">One policy was trialled and removed; the others were not measured.</p>

<div class="cols gsel mid">
  <div class="dt">
    <div class="k r">Denied-topics trial</div>
    <div class="big r-big">4 of 18</div>
    <p>legitimate questions still blocked after tuning, plus 1 of 4 held-out questions</p>
    <p class="dec mt-m"><b>Decision:</b> remove all three denied topics (D-155)</p>
  </div>
  <table class="t tight gst">
  <thead><tr><th>Policy</th><th>Status</th></tr></thead>
  <tbody>
  <tr><td>Content filters</td><td><span class="ok">used</span> on the question</td></tr>
  <tr><td>Prompt attack</td><td><span class="ok">used</span> on the question</td></tr>
  <tr><td>Sensitive information</td><td><span class="ok">configured</span> six types masked; not yet shown live</td></tr>
  <tr><td>Contextual grounding</td><td><span class="ok">used</span> separate check, 0.7</td></tr>
  <tr><td>Denied topics</td><td><span class="no">removed</span> after the trial</td></tr>
  <tr><td>Word filters</td><td>not configured</td></tr>
  <tr><td>Automated Reasoning</td><td>not used: needs formal rules</td></tr>
  </tbody>
  </table>
</div>

<p class="cap mt-m">Trial on development questions. It is not an assessment of the remaining policies.</p>

<style>
.gsel { grid-template-columns: 0.85fr 1.25fr; gap: 34px; }
.r-big { color: var(--amber); font-size: 64px; font-weight: 800; line-height: 1; margin: 4px 0 6px; }
.dt p { font-size: 20px; }
.gst td { font-size: 18px; }
</style>

<!--
Bedrock Guardrails offers several policies. We use some, tried one and removed it, and left others unused.

*(Let the audience read the figure before explaining it.)* The one we tried is denied topics: a policy that blocks whole subjects. We defined three, legal advice, financial forecasts and personnel decisions, and tuned them. Even the best configuration still blocked 4 of 18 legitimate engineering questions, and 1 of 4 questions held out from the tuning.

Be clear about what that trial measured. It measured false blocks. It did not measure what the topics would have stopped, so it does not show that denied topics bring no security benefit. My decision was a cost judgement: for a corpus approved for every employee, blocking more than a fifth of fair questions cost more than the protection was worth. So I removed all three.

The remaining policies were chosen, not measured. Content filters and the prompt-attack filter screen the question. Sensitive-information masking is configured on the draft, though not yet shown live. Contextual grounding runs as a separate check. Word filters are not configured, and Automated Reasoning checks are not used because they need formal rules and our corpus is free text.

After the model, the checks decide whether the draft is returned at all.

**If useful:** An earlier custom LLM judge for answers was dropped too: it caught no fault that the AWS judges missed.

**Reference (not spoken):**
- Small trial on development questions; it is not an assessment of the remaining policies.
- Sources: D-155 (docs/decision-log.md:1971-1975); docs/archive/research/denied-topics-trial-2026-11-25.md; infra/constructs/query-guardrails.ts:17-28, 83, 108-120; docs/research/why-not-x-and-aws-samples-2026-11-25.md:96.
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# Answer Validation

<p class="sub">A failed check returns a refusal. An unavailable service returns an error, except for the non-answer check.</p>
<img class="slide-animation" src="/animations/question-path-2.gif" alt="" aria-hidden="true">

<div class="vf">
  <div class="vc"><span class="vn">0</span><b>Question screen</b><span>guardrail, in the model call</span></div>
  <div class="va">pass →</div>
  <div class="vc"><span class="vn">1</span><b>Citations</b><span>recognised markers valid; at least one</span></div>
  <div class="va">pass →</div>
  <div class="vc"><span class="vn">2</span><b>Grounding</b><span>score from 0 to 1</span></div>
  <div class="va">pass →</div>
  <div class="vc"><span class="vn">3</span><b>Non-answer</b><span>model classifier</span></div>
  <div class="va">pass →</div>
  <div class="vc"><span class="vn">4</span><b>Audit write</b><span>before a routed reply</span></div>
  <div class="va">→</div>
  <div class="vok"><b>Answer</b><span>with sources</span><span>HTTP 200</span></div>

  <div class="vx r1"><span class="ref">refusal</span>blocked: “I can't help with this request.”</div>
  <div class="vx r2"><span class="ref">refusal</span>unknown marker, or none</div>
  <div class="vx r3"><span class="ref">refusal</span>below 0.7<span class="err">error 502</span>service unavailable</div>
  <div class="vx r4"><span class="ref">refusal</span>says NO_ANSWER<span class="open">⚠ proceeds</span>if unavailable</div>
  <div class="vx r5"><span class="err">error 502</span>write fails: no answer</div>
</div>

<div class="cols c3 mt-m vkey">
  <p><span class="ref">refusal</span> HTTP 200, a fixed sentence, no sources; audited with its reason</p>
  <p><span class="err">error 502</span> no answer and no unchecked answer</p>
  <p><span class="open">⚠ fails open</span> the answer returns; the audit record notes the outage</p>
</div>

<style>
.vf { display: grid; grid-template-columns: 1fr 44px 1fr 44px 1fr 44px 1fr 44px 1fr 30px 0.9fr; grid-template-rows: auto auto; gap: 10px 0; align-items: stretch; margin-top: 8px; }
.vc { border: 2px solid var(--blue); border-radius: 10px; padding: 6px 8px; display: grid; align-content: start; gap: 2px; background: var(--card); }
.vc b { font-size: 18px; } .vc span:not(.vn) { font-size: 14.5px; color: var(--muted); line-height: 1.25; }
.vn { width: 24px; height: 24px; border-radius: 50%; background: var(--blue); color: #fff; font-weight: 800; font-size: 14px; display: flex; align-items: center; justify-content: center; }
html.dark .vn { color: #0b1520; }
.va { font-size: 13px; font-weight: 700; color: var(--blue); align-self: center; text-align: center; }
.vok { border: 2.5px solid var(--blue); background: var(--tint-blue); border-radius: 10px; padding: 6px 8px; display: grid; align-content: center; text-align: center; }
.vok b { font-size: 19px; } .vok span { font-size: 14.5px; }
.vx { font-size: 14.5px; line-height: 1.3; display: grid; align-content: start; gap: 3px; border-top: 3px solid var(--line); padding-top: 6px; }
.r1 { grid-column: 1; grid-row: 2; } .r2 { grid-column: 3; grid-row: 2; } .r3 { grid-column: 5; grid-row: 2; } .r4 { grid-column: 7; grid-row: 2; } .r5 { grid-column: 9; grid-row: 2; }
.ref, .err, .open { display: inline-block; width: fit-content; font-size: 13.5px; font-weight: 800; border-radius: 6px; padding: 1px 7px; }
.ref { border: 2px dashed var(--amber); color: var(--amber); }
.err { border: 2px solid var(--text); color: var(--text); margin-top: 4px; }
.open { border: 2px solid var(--amber); background: var(--tint-amber); color: var(--amber); margin-top: 4px; }
.vkey p { font-size: 16px; }
</style>

<!--
After generation, a draft passes a chain of checks before anything reaches the engineer. There are three possible outcomes, and they are different things: an answer, a refusal and an error.

Start with the normal path, left to right. The question screen happens inside the model call. Then citations: every recognised citation marker in the draft must name a passage that was actually retrieved, and there must be at least one. Then grounding: a guardrail scores how well the passages support the answer, from 0 to 1, and it must reach 0.7. Then the non-answer check: a separate model call asks whether the reply actually answers, or only says it found nothing. Then the audit write. An answer returns with its sources when those checks pass.

Now the exits, along the bottom row. A blocked question gets the fixed refusal "I can't help with this request." A draft with no citation marker, or with even one marker that names no retrieved passage, is refused as a whole with "I couldn't find an answer to this in the docs." A grounding score below 0.7 refuses. A NO_ANSWER verdict refuses. A refusal is a normal response: HTTP 200, a fixed sentence, no sources, audited with its reason.

Errors are different. If the grounding service is unavailable, or the audit write fails, the caller gets HTTP 502 and no answer. We never return an answer that skipped grounding or left no record.

*(Point to the amber marker.)* One check is the exception. If the non-answer classifier is unavailable, the answer goes back anyway, and the audit record notes the outage. That is a deliberate choice of availability over strictness: by then the draft has already passed citation and grounding. So "returned" means citation and grounding passed, and the non-answer check either passed or was down.

That 0.7 is a configured threshold, not a probability that the answer is correct, and it has not been calibrated.

All of these decisions sit in one place in the code, the answer policy, and every answer path goes through it.

Two recorded outcomes show the mechanism.

**If useful:** Why refuse a whole draft for one bad marker? A citation that points at nothing means the model referenced evidence we never gave it. Rather than repair the draft, the design refuses it.

**Reference (not spoken):**
- A recognised citation marker is a bracketed number such as [2]. Code spans are skipped, and an out-of-range number glued to a word, such as `rows[0]`, stays text; an in-range glued number still counts as a marker.
- Audit steps: an unknown marker records `converse-unknown-marker` with the marker numbers; no marker records `no-evidence`. A grounding refusal returns REFUSAL_TEXT; a guardrail block returns GUARDRAIL_BLOCK_TEXT.
- Likely question: "Does every sentence need a citation?" No. Each marker covers the text since the previous marker, so a sentence after the last marker can be uncited. Grounding checks the whole answer against the cited passages.
- Sources: src/modules/answering/answer-policy.ts:10, 14, 28, 58-90; src/implementations/bedrock/converse-generation.ts:84-110, 217-241; src/implementations/bedrock/guardrails-grounding.ts:106-140; src/implementations/bedrock/bedrock-non-answer-check.ts:46; src/modules/serving/handler.ts:104-107, 254, 281-288, 362; contracts/query-settings.ts:210; docs/system/failure-modes.md Q7.8; ADR-0008; D-49.
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# When the Application Answers or Refuses

<p class="sub">Two recorded outcomes: a cited answer returned to the caller, and a refusal at the citation check.</p>
<img class="slide-animation" src="/animations/refusal.gif" alt="" aria-hidden="true">

<div class="cols c2 outc">
  <div class="oc ok-o">
    <div class="k a">Returned · our running question</div>
    <p class="oq">Who owns the communications?</p>
    <p class="oa">“According to the Incident Response Runbook, the incident commander (IC) owns communications during an incident. The engineers own the fix.”</p>
    <p class="olnk">[1] Incident Response Runbook</p>
  </div>
  <div class="oc no-o">
    <div class="k r">Refused</div>
    <p class="oq">What is the office Wi-Fi password policy for guests at the Lisbon site?</p>
    <p class="oa">“I couldn't find an answer to this in the docs.”</p>
    <p class="opath">12 passages retrieved → the draft cited none → citation check refused → grounding never ran · audit reason <span class="mono">no-evidence</span></p>
  </div>
</div>

<style>
.outc { gap: 22px; }
.oc { border-radius: 12px; padding: 12px 16px; display: flex; flex-direction: column; gap: 8px; }
.ok-o { border: 2.5px solid var(--blue); background: var(--tint-blue); }
.no-o { border: 2.5px dashed var(--amber); }
.oq { font-size: 20px; font-weight: 700; }
.oa { font-size: 21px; line-height: 1.35; }
.olnk { font-size: 18px; color: var(--blue); text-decoration: underline; }
.opath { font-size: 17px; color: var(--muted); }
</style>

<div class="src">Recorded development tests · traces 9ff10618 and 9c68d541 · sample corpus</div>

<!--
Both outcomes come from recorded development tests on the sample corpus.

On the left is our running question, and the first generated answer in this review. It was returned with its source: the incident commander owns communications, the engineers own the fix, citing the Incident Response Runbook. The passage we followed through chunking, embedding and retrieval ends here, as the cited source. Because it was returned, it passed the citation and grounding checks.

On the right is the refusal exit. The question asks about the guest Wi-Fi password policy at an office site, which nothing in the sample corpus covers. The system still retrieved 12 passages, because search always returns the nearest ones, even when none is relevant. The model followed its instruction and wrote a draft that cited nothing. The citation check refused it, so grounding never ran, and the audit record logged the reason as no evidence.

These are single recorded runs. They show the mechanism working; they do not show that every answer will be right, or that every unsupported question will be refused.

The refusal is the clear case. The harder question is what a returned answer actually establishes.

**If useful:**
- The refusal still retrieved 12 passages; its audit record shows fused scores between about 0.015 and 0.033.
- A citation refusal costs the generation call but no grounding call (appendix A7).

**Reference (not spoken):**
- The response record for trace 9ff10618 does not show whether the non-answer check ran or was unavailable; its audit record was not kept. Say "returned", not "passed every check".
- Sources: .claude/reports/dev-answers-2026-11-30/q-comms-21.json (trace 9ff10618); q-lisbon.json and audit-lisbon.json (trace 9c68d541); src/modules/answering/answer-policy.ts:10, 59-61.
-->

---
layout: default
---

<div class="sec a">05 · Retrieval and answer generation</div>

# A Grounded Answer Can Still Be Wrong

<p class="sub">Runtime checks resolve citation numbers and assess the answer against the cited passages. They do not verify each claim separately.</p>

<div class="cols c3 dims">
  <div class="panel a"><div class="k a">Grounding</div><p>Is the answer supported by the retrieved evidence?</p><p class="note">assessed at runtime</p></div>
  <div class="panel"><div class="k">Correctness</div><p>Is the information accurate?</p><p class="note">needs a reference answer</p></div>
  <div class="panel"><div class="k">Completeness</div><p>Does it cover everything the question needs?</p><p class="note">needs a reference answer</p></div>
</div>

<div class="ex mt-m">
  <div class="k">Recorded development test · “What is the incident response process and who owns it?”</div>
  <div class="cols c2 seqc mt-s">
    <div class="sq ok-s"><div class="k i">Runbook order</div><ol><li>Post in #incidents</li><li>On-call engineer becomes IC</li><li>Open a ticket under SRE-204</li></ol></div>
    <div class="sq bad-s"><div class="k r">Order in the answer ✗</div><ol><li>Post in #incidents</li><li class="sw">Open a ticket under SRE-204</li><li class="sw">On-call engineer becomes IC</li></ol></div>
  </div>
  <p class="mt-s exl">Cited the right runbook and was returned as an answer; steps 2 and 3 were swapped, and the owner, SRE, was never named.</p>
</div>

<style>
.dims p { font-size: 21px; }
.dims .note { font-size: 17px; margin-top: 6px; }
.ex .quote { font-size: 22px; font-weight: 600; }
.exl { font-size: 19px; }
.sq { border-radius: 10px; padding: 6px 12px; } .sq ol { margin: 2px 0 0; padding-left: 1.4em; } .sq li { font-size: 18px; }
.ok-s { border: 2px solid var(--green); } .bad-s { border: 2px dashed var(--amber); } .sw { color: var(--amber); font-weight: 700; }
.dims .panel p { font-size: 19px; }
</style>

<!--
It is tempting to read a returned answer as a correct answer. These are three different properties, and none contains the others.

Grounding asks whether the answer is supported by the evidence it retrieved. Correctness asks whether the information is accurate. Completeness asks whether it covers everything the question needs.

The runtime checks cover citations, grounding and whether the reply answers at all. None of them establishes correctness or completeness. For those you need a reference answer to compare against.

For example, a marker can name the runbook even when its passage fails to support the preceding claim. A separate check could compare each claim with its cited passage. Structured claim and source pairs would supply inputs for that check. The current system makes one grounding call for the answer.

*(Let the audience compare the two lists before you name the difference.)* In a recorded development test, on the smaller set of 11 sample pages, we asked "What is the incident response process and who owns it?". The answer cited the right runbook and was returned. On the left is the order in the runbook; on the right, the order in the answer. Steps 2 and 3 were swapped, and it never named SRE as the owner. The passages supported each statement; the sequence and the coverage were wrong.

A wrong answer like this need not have one cause. Retrieval may have returned only part of the page, the model may have reordered the steps, and in this example the grounding check did not flag the wrong order or the missing owner. Several small failures can combine into one wrong answer.

So a source link lets an engineer check an answer; it does not check it for them. And this is exactly the risk for the payment question: an answer can cite the right pages, be grounded, and still miss a method.

That completes the answering pipeline. The next question is who can reach it, and what can go wrong.

**If useful:**
- The proposed treatment is register item EVAL-01: make correctness and completeness acceptance criteria, with thresholds from the company set. It is the fourth decision on slide 83.

**Reference (not spoken):**
- The answer text was not kept; the comparison is from the test record. Same caveat as slide 45 on the non-answer check.
- Sources: .claude/reports/dev-answers-2026-11-30/README.md (trace 79b28d9b, 11 sample pages).
-->
