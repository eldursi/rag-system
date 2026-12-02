<template>
  <div class="integrated" role="img" aria-label="Integrated application overview: document preparation writes the index, clients call the query API, feedback is stored and notified, and evaluation uses the API. Operations observe and control the application.">
    <div class="boundary">AWS services: eu-west-1 <span>GitLab, Confluence and Backstage are external; inference can use other EU Regions</span></div>
    <div class="row">
      <div class="external"><b>GitLab / Confluence</b><small>approved scopes</small></div><div class="arrow">→</div>
      <div class="box green"><img src="/icons/stepfunctions.svg"><b>ExportSource</b><small>per source → corpus S3</small></div><div class="arrow">→</div>
      <div class="box green"><img src="/icons/kb.svg"><b>IngestSource + Knowledge Base</b><small>chunk and embed</small></div><div class="arrow">→</div>
      <div class="box green"><img src="/icons/s3vectors.svg"><b>S3 Vectors</b><small>searchable index</small></div>
    </div>
    <div class="row">
      <div class="external"><b>Backstage</b><small>frontend + backend</small></div><div class="arrow">→</div>
      <div class="box"><img src="/icons/apigw.svg"><b>API Gateway</b><small>query + feedback</small></div><div class="arrow">→</div>
      <div class="box"><img src="/icons/lambda.svg"><b>Query Lambda</b><small>retrieve, answer, validate</small></div><div class="arrow">→</div>
      <div class="box"><img src="/icons/model.svg"><b>Bedrock</b><small>models + guardrails</small></div>
    </div>
    <div class="row supporting">
      <div class="box"><img src="/icons/dynamodb.svg"><b>State</b><small>sessions · limits · feedback · sync</small></div>
      <div class="box"><img src="/icons/sns.svg"><b>Feedback</b><small>stream → notifier → SNS</small></div>
      <div class="box"><img src="/icons/logs.svg"><b>Operations</b><small>audit · alarms · budget control</small></div>
      <div class="box"><img src="/icons/lambda.svg"><b>Evaluation</b><small>CLI; scheduled runner optional</small></div>
    </div>
    <div class="foot">Query reads the index and state. Feedback and evaluation use the same API. MCP gateway is a proposed company integration; Cursor remains untested.</div>
  </div>
</template>
<style scoped>
.integrated { padding:10px 12px; }
.boundary { font-size:17px; font-weight:800; color:var(--blue); }.boundary span { float:right; font-size:13px; font-weight:400; color:var(--muted); }
.row { display:flex; align-items:stretch; gap:8px; margin-top:10px; }.box,.external { flex:1; min-width:0; border:1.5px solid var(--blue); border-radius:7px; padding:7px; display:grid; grid-template-columns:30px 1fr; align-content:center; column-gap:5px; }
.external { border-color:var(--slate); display:block; }.green { border-color:var(--green); }.box img { width:27px; height:27px; grid-row:span 2; }.box b,.external b { font-size:15px; line-height:1.15; }.box small,.external small { display:block; font-size:12px; line-height:1.2; }.arrow { align-self:center; color:var(--blue); font-size:22px; }.supporting .box { border-style:dashed; }.foot { margin-top:9px; font-size:14px; line-height:1.3; }
</style>
