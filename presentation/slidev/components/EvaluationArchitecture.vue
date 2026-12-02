<template>
  <svg class="evaluation-architecture light-art" viewBox="0 0 1000 405" role="img" aria-label="Evaluation architecture: the CLI or optional EventBridge rule and Lambda call the deployed API. Both may read CloudWatch audit records. The CLI can write observations to a file; the Lambda logs observations. Offline scoring uses those observations and can call AgentCore judges. CI tests a fixture and optionally scores supplied observations." xmlns="http://www.w3.org/2000/svg">
    <defs><marker id="eval-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="#2251b8" /></marker></defs>
    <rect width="1000" height="405" fill="white" />
    <text x="20" y="24" class="heading">EXECUTE AGAINST DEPLOYED API</text>
    <rect x="18" y="38" width="170" height="62" rx="7" class="box"/><text x="103" y="63" text-anchor="middle" class="title">CLI runner</text><text x="103" y="85" text-anchor="middle" class="detail">on demand · reads cases</text>
    <rect x="18" y="120" width="170" height="68" rx="7" class="box optional"/><image href="/icons/eventbridge.svg" x="28" y="134" width="36" height="36"/><text x="122" y="147" text-anchor="middle" class="title">EventBridge</text><text x="122" y="169" text-anchor="middle" class="detail">opt-in schedule</text>
    <rect x="225" y="120" width="178" height="68" rx="7" class="box optional"/><image href="/icons/lambda.svg" x="235" y="134" width="36" height="36"/><text x="320" y="147" text-anchor="middle" class="title">Eval Lambda</text><text x="320" y="169" text-anchor="middle" class="detail">bundled cases</text>
    <rect x="458" y="78" width="205" height="68" rx="7" class="box"/><image href="/icons/apigw.svg" x="468" y="92" width="36" height="36"/><text x="568" y="105" text-anchor="middle" class="title">API Gateway</text><text x="568" y="127" text-anchor="middle" class="detail">POST /query</text>
    <rect x="710" y="78" width="260" height="68" rx="7" class="box"/><image href="/icons/lambda.svg" x="722" y="92" width="36" height="36"/><text x="852" y="105" text-anchor="middle" class="title">Query Lambda</text><text x="852" y="127" text-anchor="middle" class="detail">same answer path as users</text>
    <path d="M188 69 L420 69 L420 94 L453 94 M188 154 L220 154 M403 154 L428 154 L428 129 L453 129 M663 112 L705 112" class="arrow" />
    <rect x="712" y="170" width="258" height="64" rx="7" class="box"/><image href="/icons/logs.svg" x="722" y="182" width="37" height="37"/><text x="853" y="196" text-anchor="middle" class="title">CloudWatch Logs</text><text x="853" y="218" text-anchor="middle" class="detail">audit by trace ID</text>
    <path d="M840 146 L840 165" class="arrow" />
    <path d="M314 188 L314 218 L706 218" class="arrow audit" />
    <text x="20" y="247" class="heading">RECORD AND SCORE</text>
    <rect x="20" y="262" width="200" height="92" rx="7" class="box"/><text x="120" y="286" text-anchor="middle" class="title">Observations</text><text x="120" y="310" text-anchor="middle" class="detail">CLI: optional local file</text><text x="120" y="333" text-anchor="middle" class="detail">Lambda: CloudWatch log</text>
    <rect x="266" y="262" width="214" height="92" rx="7" class="box"/><text x="373" y="287" text-anchor="middle" class="title">Offline scorer</text><text x="373" y="310" text-anchor="middle" class="detail">dataset + pass marks</text><text x="373" y="333" text-anchor="middle" class="detail">report and exit status</text>
    <rect x="526" y="262" width="205" height="92" rx="7" class="box optional"/><text x="628" y="287" text-anchor="middle" class="title">AgentCore judges</text><text x="628" y="310" text-anchor="middle" class="detail">optional scoring calls</text><text x="628" y="333" text-anchor="middle" class="detail">not the scheduled runner</text>
    <rect x="775" y="262" width="195" height="92" rx="7" class="box"/><text x="872" y="287" text-anchor="middle" class="title">CI eval gate</text><text x="872" y="310" text-anchor="middle" class="detail">fixture + supplied run</text><text x="872" y="333" text-anchor="middle" class="detail">pipeline not exercised</text>
    <path d="M220 307 L261 307 M480 307 L521 307" class="arrow" />
    <path d="M872 354 L872 369 L373 369 L373 359" class="arrow audit" />
    <text x="20" y="389" class="detail">Audit lookup: CLI optional; scheduled Lambda reads by trace ID. Observations need a separate scoring step.</text>
  </svg>
</template>

<style scoped>
.evaluation-architecture { width: 100%; max-height: 315px; display: block; }
.box { fill: #fff; stroke: #214a8a; stroke-width: 2; }
.box.optional { stroke-dasharray: 7 4; }
.arrow { fill: none; stroke: #2251b8; stroke-width: 2; marker-end: url(#eval-arrow); }
.audit { stroke-dasharray: 5 4; }
.heading { fill: #2251b8; font: 700 15px Inter, sans-serif; letter-spacing: .05em; }
.title { fill: #111827; font: 700 17px Inter, sans-serif; }
.detail { fill: #293b55; font: 15px Inter, sans-serif; }
</style>
