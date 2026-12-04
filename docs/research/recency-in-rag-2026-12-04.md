# Recency in retrieval and answers (2026-12-04)

Owner goal: turn on the reranker. Then give recently updated documents more weight with a small age
penalty in our code. Show each passage's last-updated date to the answer model, so that an answer can say
"page X (updated March 2026) says ...; an older page says ...".

This page is a dated research record. It changes no code and no AWS resource.

**Terms used on this page.**

- *Reranker*: a model that reads the question and each passage and gives each passage a relevance score.
  Here it is Bedrock Rerank in eu-central-1, context `rerankerModelArn`. It is off today.
- *Decay function*: a function of document age that starts at 1 and falls towards a lower value.
- *Half-life*: the age at which the decay part of the function has fallen to half.
- *Floor*: the lowest value the age factor can reach. It limits the size of the penalty.
- *Grounding check*: the Bedrock Guardrails contextual grounding check. It scores whether the answer is
  supported by a "grounding source" text.

**Already established (not repeated here).** No documented setting in Bedrock Rerank, KB Retrieve or
S3 Vectors boosts by date. Date filters exist, but they exclude documents. Rerank returns a float
`relevanceScore`. Cohere warns that score ratios are not relevance ratios.

## How the code works today

These facts come from the code at `50dc954f`.

1. Hybrid search returns 12 passages (`DEFAULT_NUMBER_OF_RESULTS`, `src/implementations/s3vectors/hybrid-retrieval.ts:31`).
   Deprecated pages are filtered out by default (`suppressDeprecated`, line 59).
2. Each passage can carry `modifiedAt` in epoch seconds (`toPassage`, lines 125-131).
   GitLab sets it from the last commit date of the file (`ingestion/core/gitlab-scope-adapter.ts:144-150`).
   A GitLab file without a commit date is not imported. Confluence sets it from the page version time
   (`ingestion/core/confluence-content.ts:54`). It is dropped when absent.
3. With a reranker, `rerank()` only **reorders** the 12 passages. All 12 still go to the model
   (`src/implementations/bedrock/converse-generation.ts:166-174`). The code reads only `index` from
   each Rerank result. It does not read `relevanceScore`.
4. The prompt shows each passage as `[n] title` and then the text (`passagesPrompt`). No date is shown.
5. The grounding source is the text of the cited passages only, joined and deduplicated by text
   (`src/modules/answering/answer-policy.ts:66-68`).
6. The contextual grounding filter runs on the **Classic** tier, also when context `guardrailTier` is
   `standard`. CloudFormation has no tier property for it yet (`infra/constructs/query-guardrails.ts:65-68`).
7. The chat UI already shows "updated <date>" on each citation that has `modifiedAt`
   (`frontend/packages/backstage-plugin-rag/src/chat/answer-view.ts:74`).

Fact 3 matters for the whole design. An age penalty changes only the **order** of the 12 passages in the
prompt. It does not decide which passages the model sees. Order still has some effect: models use
information at the start and end of a long context better than information in the middle
([Liu et al. 2023, "Lost in the Middle", arXiv 2307.03172](https://arxiv.org/abs/2307.03172)).
But the larger lever for the owner's goal is the date in the prompt and the instruction about conflicts.

## 1. Methods that combine relevance with recency

| Method | Where it is used | Shape and parameters |
| --- | --- | --- |
| Decay function, multiplied with the relevance score | Elasticsearch `function_score` | `gauss`, `exp` or `linear` decay on a date field. `origin` (default now), `scale` (distance where the score equals `decay`), `offset` (no decay inside it), `decay` (default 0.5). `boost_mode` default is `multiply`. A missing field gives 1. [Elastic docs](https://www.elastic.co/guide/en/elasticsearch/reference/current/query-dsl-function-score-query.html) |
| Freshness scoring function with interpolation | Azure AI Search scoring profiles | `freshness` function on a datetime field. `boostingDuration` sets the window (for example `P365D`). `boost` is a positive multiplier. Interpolation is `linear` (default), `constant`, `quadratic` or `logarithmic`. [Azure docs](https://learn.microsoft.com/en-us/azure/search/index-add-scoring-profiles) |
| Freshness boost with control points | Google Vertex AI Search | `boostControlSpec` with `attributeType: FRESHNESS`. Control points map an age (for example `7D`, `30D`, `90D`) to a `boostAmount` in [-1, 1], with linear interpolation between them. The docs advise starting with boosts of 0.1 or less, because strong boosts can override relevance. [Google docs](https://docs.cloud.google.com/generative-ai-app-builder/docs/boost-search-results) |
| Freshness rank feature | Vespa | `freshness(name) = max(1 - age/maxAge, 0)`. A log-scale variant gives 0.5 at `halfResponse`. Defaults: `maxAge` about 3 months, `halfResponse` 7 days. [rank features](https://docs.vespa.ai/en/reference/rank-features.html), [defaults](https://docs.vespa.ai/en/reference/rank-feature-configuration.html) |
| Weighted blend after min-max normalisation | Weaviate `boost` | Exponential (default), Gaussian or linear time decay with `scale`, `decay`, `offset`. `final = (1 - weight) * primary_norm + weight * boost_norm`, both min-max normalised to [0, 1]. Default `weight` 0.5. [Weaviate docs](https://docs.weaviate.io/weaviate/search/boost) |
| Weighted sum with a half-life prior | Research on RAG | `score = a * cos(q, d) + (1 - a) * 0.5^(age_days / h)`, default `a` 0.7, `h` 14 days, on log data. The later version calls freshness "real but partial and parameter-sensitive". [Grofsky, arXiv 2509.19376](https://arxiv.org/html/2509.19376v1) |
| Time-weighted retriever | LangChain | `semantic_similarity + (1 - decay_rate)^hours_passed`, where hours count from **last access**, not from the document date. Old reference default `decay_rate` 0.01 [VERIFY]. It is a memory pattern for agents, not a document-age pattern. [LangChain reference](https://reference.langchain.com/python/langchain-classic/retrievers/time_weighted_retriever/TimeWeightedVectorStoreRetriever/decay_rate) |
| Recency post-processors | LlamaIndex | `FixedRecencyPostprocessor` sorts by a `date_key` and keeps the top K. `EmbeddingRecencyPostprocessor` sorts by date and drops older near-duplicates. `TimeWeightedPostprocessor` uses retrieval history, not the document date. [LlamaIndex docs](https://developers.llamaindex.ai/python/framework/module_guides/querying/node_postprocessors/node_postprocessors/) |
| Query-dependent recency | Yahoo web search | A high-precision classifier finds recency-sensitive queries. Only those queries use a ranking model trained for recency. [Dong et al., WSDM 2010](https://videolectures.net/wsdm2010_dong_trr/) (abstract only read) |

**How production systems choose the parameters.** No vendor gives a universal value. The documented
pattern is:

- Match the window to how fast the content changes. Vespa's defaults (7 days, 3 months) and the
  14-day half-life in arXiv 2509.19376 are for news and event logs. Azure's example uses 365 days.
- Start with a small boost and tune with evaluation queries. Google says 0.1 or less to start.
- Use an `offset` or grace period so that recent edits are not separated by days.
- Keep a floor. Elastic `exp` and `gauss` never reach 0. Elastic `linear` does reach 0.

## 2. Combining an uncalibrated reranker score with a freshness factor

Cohere says its relevance scores are normalised to [0, 1], but a score of 0.91 is not "twice as relevant"
as 0.45 ([Cohere best practices](https://docs.cohere.com/docs/reranking-best-practices)). So any fixed
arithmetic on the score has a different effect at different score levels. Systems handle this in 4 ways.

1. **Multiply after the reranker.** Azure AI Search applies the scoring profile again after its semantic
   reranker. It writes `@search.rerankerBoostedScore` and sorts by it. Azure says the reranker "can erase
   the benefit" of a freshness boost applied before it, which is why it applies the boost again after it
   ([Azure docs](https://learn.microsoft.com/en-us/azure/search/semantic-how-to-enable-scoring-profiles)).
   This is the closest vendor precedent for the owner's plan.
2. **Normalise first, then blend.** Weaviate min-max normalises both scores to [0, 1] before a weighted sum.
   TempRALM standardises the time score to the mean and spread of the semantic score
   ([Gade and Jetcheva, arXiv 2401.13222](https://arxiv.org/html/2401.13222v2)). Min-max over only 12
   passages is unstable: one outlier sets the scale for all.
3. **Bound the effect with a floor.** If the age factor is never below `floor`, recency can only swap 2
   passages whose scores differ by less than a factor of `1 / floor`. That is a relevance band in practice.
   This is a property of the formula, not a vendor statement.
4. **Rerank last.** Weaviate's 1.39 release notes say that with both `boost` and `rerank`, the reranker runs
   last and decides the order ([Weaviate blog](https://weaviate.io/blog/weaviate-1-39-release)). Cloudflare
   AI Search also boosts before reranking ([Cloudflare docs](https://developers.cloudflare.com/ai-search/configuration/retrieval/boosting/)).
   In both, a boost before the reranker can be undone. So our penalty must run after Rerank.

## 3. Query intent: do not penalise old pages for historical questions

- Yahoo applied recency ranking only to queries that a classifier marked as recency-sensitive (Dong et al. 2010).
- Re3 separates "relevance" questions (anchored to a time in the query) from "recency" questions (anchored
  to today). It uses a learned gate between semantic and time scores. Without the gate, recall@1 on its
  hybrid set fell from 0.742 to 0.268 ([Cao et al., arXiv 2509.01306](https://arxiv.org/html/2509.01306v1)).
  The lesson: a fixed recency weight on a question about a past time hurts badly.
- arXiv 2509.19376 names 2 problems: "freshness" (the user wants the latest) and "as-of correctness"
  (the user names a date). A recency prior solves only the first.
- TempRALM masks documents dated after the query time. That only fits "as of" questions.

For this repo, a learned classifier is too much. A simple rule is enough to start: skip the penalty when
the standalone question names a year, a month and year, a quarter, or a past-time word
("history", "originally", "previously", "used to", "old version", "when did", "when was").
Run the rule on the rewritten standalone question (`searchText`), not the raw follow-up.

## 4. Showing dates to the answer model

**Structure.** Anthropic's prompting guide says to put long documents above the question. It says to wrap
each document with its metadata in tags, such as `<source>` and `<document_content>`
([Claude prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)).
A date line in each passage header follows that advice.

**Known risk: LLM recency bias.** Fang et al. added artificial publication dates to TREC passages. All 7
tested LLMs promoted newer passages. The mean year of the top 10 moved forward by up to 4.78 years.
Pairwise preferences between equally relevant passages reversed in up to 25% of cases. Larger models
reduced the bias, but none removed it ([arXiv 2509.11353](https://arxiv.org/abs/2509.11353)). The study is
on reranking, not on answer writing, so the size of the effect in our answers is [VERIFY].
Consequence for us: showing dates already pushes the model towards newer passages. A code penalty
plus dates in the prompt push twice. So the code penalty must stay small.

**Known risk: models adopt retrieved text.** ClashEval found that models accept wrong retrieved content
over their own correct prior knowledge more than 60% of the time
([Wu, Wu and Zou, arXiv 2404.10198](https://arxiv.org/abs/2404.10198)). An outdated passage is "wrong
retrieved content". The model needs an explicit rule for passages that disagree.

**Prompt patterns that follow from the sources.**

- Put the date on its own header line in each passage, in 1 fixed absolute format.
- Tell the model what the date means: the last edit of the page, not a review date.
- Tell the model to name both pages and both dates when passages disagree, and to say which is newer.
- Tell the model to prefer the newer page only when 2 passages answer the same point differently, and not
  when the question asks about an earlier time.
- Tell the model to write dates as shown and not to compute ages ("3 months ago"). The model does not
  know today's date, and the grounding source would not contain it.

## 5. The grounding check and dates

The AWS docs say: "Any new information introduced in the response will be considered un-grounded." They also
say the Classic tier "evaluates strict grounding": any information not stated in the grounding source lowers
the score, "including reasonable inferences"
([contextual grounding docs](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html)).
Our grounding filter runs on Classic (fact 6).

So if the answer says "updated March 2026" and that date is only in the prompt header, the date is not in
the grounding source. By the documented rule, it lowers the grounding score. Whether 1 date drops a
whole answer below our threshold is [VERIFY]. Test it with 2 `ApplyGuardrail` calls, with and without
the header in the source.

**What the grounding source must contain.** The same header line the model saw, then the passage text, for
each cited passage. The limit is 100,000 characters for the grounding source. 12 headers of about 80
characters each are small. Headers add characters, and the grounding check bills by text units, so the
cost rises a little [VERIFY the text-unit count for the grounding source].

Also use the same date words in the header that the answer will use. "14 March 2026" lets the model write
"March 2026" with little paraphrase. Whether Classic accepts "March 2026" against "2026-03-14" is [VERIFY].

## 6. Other things the owner should think about

- **An edit date is not a truth date.** A typo fix makes an old page look new. A GitLab file moved or
  reformatted gets a new commit date. The prompt must say "last edited", and the UI already says "updated".
- **Stale-content label.** The UI shows "updated <date>" on citations today. An owner choice: add a
  "may be out of date" label when every cited page is older than N months (for example 24). This needs no
  backend change.
- **Deprecated pages.** The `deprecated` filter already removes pages marked deprecated. That is a stronger
  and clearer signal than age. Encourage page owners to use it.
- **GitLab and Confluence copies of the same content.** The 2 dates come from different clocks (commit date
  and page version time). A copy can be newer only because someone re-saved it. Near-duplicates also use 2 of
  the 12 slots. An option for later: drop an older passage that is very similar to a newer one, as LlamaIndex
  `EmbeddingRecencyPostprocessor` does. This is not part of the current goal.
- **Relevance score is not read today.** The penalty needs `relevanceScore` from each Rerank result.
  `rerank()` reads only `index`.
- **No cut after reranking.** All 12 passages reach the model. A later owner decision could keep only the
  top N after the penalty. That would make the penalty decide inclusion, which raises the risk. Do not do it
  in the same change.
- **Evaluation order changes.** The eval runner reads the prompt order for retrieval recall@k
  (`converse-generation.ts:13`). Measure recall@k before and after the penalty.
- **Clock in tests.** Compute age from an injected "now", so unit tests are stable.
- **Reranker model choice.** The tests use both `cohere.rerank-v3-5:0` and `amazon.rerank-v1:0`. Their score
  distributions differ. Tune the floor after the model is chosen.

## Recommendation for this repo

**Order of steps.** (1) Turn on the reranker and measure. (2) Add the dates to the prompt and the grounding
source. (3) Add the age penalty. Steps 2 and 3 are separate changes, so that each can be measured.

**Formula.** Apply it after Rerank, to Rerank's `relevanceScore`. Sort by the result.

```text
ageDays   = max(0, now - modifiedAt) / 86400
excess    = max(0, ageDays - graceDays)
ageFactor = floor + (1 - floor) * 0.5 ^ (excess / halfLifeDays)
score     = relevanceScore * ageFactor          (ageFactor = 1 when the intent rule says "historical")
```

This is Elastic's `exp` decay with an `offset` and a floor, combined in `multiply` mode, as Azure does after
its reranker.

**Starting values.**

| Setting | Value | Reason |
| --- | --- | --- |
| `halfLifeDays` | 365 | Engineering docs change over months, not days. Azure's example uses a 365-day window. The 7-day and 14-day values in Vespa and arXiv 2509.19376 are for news and logs. |
| `graceDays` | 90 | Pages edited in the same quarter are treated as equally fresh. This is Elastic's `offset`. |
| `floor` | 0.85 | The maximum penalty is 15%. Recency can swap only passages whose scores differ by less than about 18% (1 / 0.85). Google advises boosts of 0.1 or less to start. The model also has its own recency bias. |

Resulting factors: 6 months 0.976, 1 year 0.939, 2 years 0.894, 3 years 0.872, 5 years 0.856.

Make the 3 values constants first. Make them settings in `contracts/query-settings.ts` only if evaluation
shows a need to tune them per deployment.

**Unknown date.** Use `ageFactor = 1`, as Elastic does for a missing field. In this corpus, an unknown date
should be rare: GitLab files without a commit date are not imported. Log the count of undated passages per
answer, so that a rise shows. In the prompt, write "Last updated: unknown".

**Intent rule.** Set `ageFactor = 1` for all passages when the standalone question matches the historical
rule in section 3. Keep the dates in the prompt in this case too.

**Prompt change.** Header per passage:

```text
[3] Deployment runbook
Last updated: 14 March 2026
<passage text>
```

Add to `SYSTEM_PROMPT`:

```text
Each passage shows the date its page was last edited. When passages disagree on the same point, say so,
name each page with its date, and say which is newer. Prefer the newer page, unless the question asks
about an earlier time. A newer date alone does not make a passage correct. Write dates as they are shown;
do not compute ages such as "3 months ago".
```

**Grounding-source change.** In `AnswerPolicy.finalise`, build the grounding source from the header line plus
the text of each cited passage, not the text alone. Deduplicate on header plus text. This keeps a date in
the answer inside the grounding source. Put the header format in 1 function that both the prompt and the
grounding source use. `AnswerPolicy` is in `src/modules`, so the shared function must not live in
`src/implementations` (rule 3).

**Evaluation cases to add.** The eval set needs pages with controlled dates. GitLab dates come from commit
dates, so sample pages may need controlled Confluence versions or a fixture path [VERIFY how the sample corpus
gets fixed dates]. The deterministic layer is a unit test of the ranking function with a fixed clock.

1. *Conflict, newer wins.* 2 pages give different values for the same setting, 2 years apart. Expect the newer
   value, both pages cited, and both dates named.
2. *Historical question.* "What did we decide about X in 2024?" Expect the 2024 page as the source. Expect no penalty in the trace.
3. *Old canonical page, no rival.* A 4-year-old page is the only answer. Expect it still cited and the answer not refused.
4. *Relevance beats recency.* A new page that only mentions the topic, and an old page that answers it. Expect the old page first.
5. *Undated passage.* Expect "unknown" in the prompt and no crash.
6. *Grounding with a date.* An answer that states a page date. Expect the grounding check to pass with the new
   source, and record the score without the header for comparison.
7. *Follow-up.* A follow-up "and before that?" after a current-state question. Expect the intent rule to fire on
   the rewritten question.

Record retrieval recall@k and the pass marks before and after each of the 3 steps.

## Sources

- Elastic `function_score` decay: https://www.elastic.co/guide/en/elasticsearch/reference/current/query-dsl-function-score-query.html
- Azure AI Search scoring profiles: https://learn.microsoft.com/en-us/azure/search/index-add-scoring-profiles
- Azure scoring profiles with semantic ranking: https://learn.microsoft.com/en-us/azure/search/semantic-how-to-enable-scoring-profiles
- Google Vertex AI Search boosting: https://docs.cloud.google.com/generative-ai-app-builder/docs/boost-search-results
- Vespa rank features: https://docs.vespa.ai/en/reference/rank-features.html and https://docs.vespa.ai/en/reference/rank-feature-configuration.html
- Weaviate boost: https://docs.weaviate.io/weaviate/search/boost and https://weaviate.io/blog/weaviate-1-39-release
- Cloudflare AI Search boosting: https://developers.cloudflare.com/ai-search/configuration/retrieval/boosting/
- Cohere rerank best practices: https://docs.cohere.com/docs/reranking-best-practices
- LangChain time-weighted retriever: https://reference.langchain.com/python/langchain-classic/retrievers/time_weighted_retriever/TimeWeightedVectorStoreRetriever/decay_rate
- LlamaIndex node post-processors: https://developers.llamaindex.ai/python/framework/module_guides/querying/node_postprocessors/node_postprocessors/
- AWS contextual grounding check: https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html
- Claude prompting best practices (long context): https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices
- Dong et al., Towards Recency Ranking in Web Search, WSDM 2010: https://videolectures.net/wsdm2010_dong_trr/
- Grofsky, arXiv 2509.19376: https://arxiv.org/html/2509.19376v1
- Fang et al., recency bias in LLM rerankers, arXiv 2509.11353: https://arxiv.org/abs/2509.11353
- Cao et al., Re3, arXiv 2509.01306: https://arxiv.org/html/2509.01306v1
- Gade and Jetcheva, TempRALM, arXiv 2401.13222: https://arxiv.org/html/2401.13222v2
- Wu, Wu and Zou, ClashEval, arXiv 2404.10198: https://arxiv.org/abs/2404.10198
- Liu et al., Lost in the Middle, arXiv 2307.03172: https://arxiv.org/abs/2307.03172
