---
layout: default
---

<div class="sec">15 · Cost management</div>

# Cost Management and Usage Controls

<p class="sub">The daily question limit stops new questions immediately; the budget reacts hours later and does not stop ingestion or storage.</p>

<table class="t tight cost">
<thead><tr><th style="width:24%">Control</th><th>What it does</th><th class="num">Dev limit</th><th class="num">Proposed production</th></tr></thead>
<tbody>
<tr><td>Daily question limit</td><td>Further questions get HTTP 429 until midnight UTC</td><td class="num">40 a day</td><td class="num">125 a day</td></tr>
<tr><td>Monthly budget</td><td>At 100 % of actual spend, sets the spend stop</td><td class="num">84 USD</td><td class="num">263 USD</td></tr>
<tr><td>Alerts</td><td>Email on the daily budget and on cost anomalies</td><td class="num">yes</td><td class="num">yes</td></tr>
</tbody>
</table>

<div class="cols c2 mt-m costn">
  <div class="panel r"><p>Billing data arrives hours late, so the budget is a backstop. Neither control stops ingestion, storage or other running infrastructure.</p></div>
  <div>
    <p class="spend"><b>1.17 USD</b> historical development spend over one month</p>
    <p class="note">Not a production cost.</p>
    <p><b>Production cost model outstanding.</b></p>
  </div>
</div>

<style>
.cost td { font-size: 19px; }
.costn p { font-size: 20px; }
.spend b { font-size: 30px; color: var(--blue); }
</style>

<!--
The daily question limit and the monthly budget respond on different timescales.

The daily question limit acts immediately. Once it is reached, further questions get HTTP 429 until midnight UTC. Development allows 40 a day; the proposed production limit is 125. The monthly budget is the backstop: when actual spend reaches 100 % of it, it sets the spend stop. But billing data arrives hours late, so the budget reacts hours after the spend.

Both controls stop questions. Neither stops scheduled ingestion, storage or the rest of the infrastructure, which keep running and keep costing.

On actual cost, measured development spend over one month was 1.17 US dollars, on a sample corpus with a few questions a day. That is not a production cost and I would not extrapolate from it. Storage and ingestion depend on the size and change rate of the real corpus, which we have not measured, so production cost modelling is outstanding. Company usage can provide those numbers.

**If useful:** there are also email alerts on a daily budget and on cost anomalies. Earlier production estimates described an answer path that has since been removed, so they are no longer used. Requests per question, by type, are in appendix A7.

**Reference (not spoken):**
- Register: OPS-04 (M: production cost model outstanding; question limit does not stop ingestion or storage). alternatives-and-cost.md still has 9 `[VERIFY]` inputs.
- Figures: dev 40 questions a day, budget 84 USD; proposed production 125 a day, 263 USD.
- Sources: contracts/query-settings.ts:141; infra/config.ts:41-43; deployment/production.json; infra/constructs/cost-control-construct.ts:1-6, 168-240; docs/RUNBOOK.md:429; docs/system/alternatives-and-cost.md:198 and the Converse cost section; .claude/reports/dev-answers-2026-11-30/cost-explorer-nov.json. Appendix A4, A7.
-->

---
layout: default
---

<div class="sec">15 · Cost management</div>

# Cost Enforcement Flow

<p class="sub">The daily cap blocks a question immediately. The budget watcher blocks later questions after delayed billing data arrives.</p>

<div class="flow a cost-flow">
  <div class="st a"><b>Question</b>Query Lambda reads and conditionally updates the daily count</div><div class="ar"></div>
  <div class="st a"><b>CostTable</b>Over cap returns 429 immediately</div>
</div>

<div class="flow mt-l cost-budget">
  <div class="st"><b>AWS Budgets</b>Monthly actual reaches 100%</div><div class="ar"></div>
  <div class="st"><b>SNS notification</b>Billing data arrives hours later</div><div class="ar"></div>
  <div class="st"><b>Budget watcher</b>Writes spend-stop item</div><div class="ar"></div>
  <div class="st"><b>CostTable</b>Spend-stop state persists</div><div class="ar"></div>
  <div class="st"><b>Query Lambda</b>Reads state; returns 429 until reset</div>
</div>

<p class="note mt-l">Ingestion, storage and alerts continue while answering is stopped. The budget does not prevent spending before its data arrives.</p>

<style>.cost-flow .st, .cost-budget .st { font-size: 17px; } .cost-budget .ar { flex-basis: 28px; }</style>

<!--
Two controls operate on different clocks. Each question reads the spend-stop state and conditionally increments the daily count. The first question over the daily cap receives 429 immediately.

The monthly budget has delayed billing data. When actual spend reaches 100 percent and the notification arrives, SNS invokes the budget watcher. It writes a spend-stop item in the cost table. The query Lambda then returns 429 until an operator clears that item.

Stopping answers does not stop ingestion, storage, alarms or budget processing. The budget protects later spend but cannot prevent the spend between a model call and delayed billing data.

**Reference (not spoken):**
- The cost filter is organisation-wide `project=rag-system`; no per-team cost logic exists.
- Sources: src/implementations/dynamo/dynamo-cost-guard.ts; infra/lambdas/budget-watcher/index.ts; infra/constructs/cost-control-construct.ts; ADR-0005; ADR-0007.
-->
