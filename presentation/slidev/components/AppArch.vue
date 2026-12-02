<script setup lang="ts">
// Logical application view (C4 container level): who consumes the service, what the
// knowledge-query API is responsible for, and what it depends on. No AWS service names
// except in the small "runs on" lines. `step`: 0 = consumers and API, 1 = plus dependencies,
// 2 = plus the proposed MCP consumer.
const props = withDefaults(defineProps<{ step?: number }>(), { step: 99 })
const resp = [
  'Handler: edge checks, audit, feedback',
  'Router: content and cost checks',
  'Conversation: read and save turns',
  'Generation: rewrite, retrieve, prompt',
  'Bedrock Converse: draft answer',
  'AnswerPolicy: validate or refuse',
  'Interfaces connect AWS implementations',
]
</script>

<template>
  <svg class="app" viewBox="0 0 1000 392" role="img" aria-label="Application view. Consumers: the Backstage frontend plugin calls the Backstage backend plugin, which calls the knowledge-query API; a proposed MCP gateway for coding tools would call the same API. The API (API Gateway and the query Lambda) owns edge checks, limits, sessions, retrieval, generation, the answer policy and the audit record. It reads the searchable index and keeps state in DynamoDB. Document preparation reads approved GitLab and Confluence scopes, writes the index and keeps locks and freshness in the same state store." font-family="Inter, Helvetica, Arial, sans-serif">
    <!-- consumers -->
    <text x="20" y="22" class="hdr">Consumers</text>
    <rect x="20" y="36" width="220" height="84" rx="10" class="bx a" />
    <text x="130" y="68" text-anchor="middle" class="nm">Backstage frontend</text>
    <text x="130" y="94" text-anchor="middle" class="sb">chat widget, source links</text>
    <path d="M130,122 L130,152" class="ln a" /><polyline points="124,144 130,154 136,144" class="hd a" />
    <rect x="20" y="156" width="220" height="104" rx="10" class="bx a" />
    <text x="130" y="186" text-anchor="middle" class="nm">Backstage backend</text>
    <text x="130" y="212" text-anchor="middle" class="sb">per-user limits</text>
    <text x="130" y="236" text-anchor="middle" class="sb">adds user hash, secret</text>
    <path d="M242,208 L292,208" class="ln a" /><polyline points="284,202 294,208 284,214" class="hd a" />
    <g :class="{ gone: props.step < 2 }" class="fade">
      <rect x="20" y="290" width="220" height="84" rx="10" class="bx p" />
      <text x="130" y="322" text-anchor="middle" class="nm">MCP gateway</text>
      <text x="130" y="348" text-anchor="middle" class="sb">coding tools · proposed</text>
      <path d="M242,330 L270,330 L270,240 L292,240" class="ln p" /><polyline points="284,234 294,240 284,246" class="hd p" />
    </g>

    <!-- the API -->
    <rect x="296" y="10" width="384" height="282" rx="12" class="api" />
    <text x="488" y="42" text-anchor="middle" class="nm big">Knowledge-query API</text>
    <text x="488" y="66" text-anchor="middle" class="sb">runs on API Gateway and one query Lambda</text>
    <g v-for="(r, i) in resp" :key="i">
      <circle cx="324" :cy="98 + i * 29" r="4" class="dot" />
      <text x="338" :y="104 + i * 29" class="rs">{{ r }}</text>
    </g>

    <!-- dependencies -->
    <g :class="{ gone: props.step < 1 }" class="fade">
      <rect x="296" y="318" width="384" height="62" rx="10" class="bx s" />
      <text x="488" y="344" text-anchor="middle" class="nm">State store</text>
      <text x="488" y="368" text-anchor="middle" class="sb">limits, sessions, locks, freshness · DynamoDB</text>
      <path d="M488,294 L488,314" class="ln s" /><polyline points="482,306 488,316 494,306" class="hd s" />

      <text x="980" y="22" text-anchor="end" class="hdr">Dependencies</text>
      <rect x="740" y="36" width="240" height="84" rx="10" class="bx s" />
      <text x="860" y="68" text-anchor="middle" class="nm">Searchable index</text>
      <text x="860" y="94" text-anchor="middle" class="sb">S3 Vectors</text>
      <path d="M682,78 L736,78" class="ln a" /><polyline points="728,72 738,78 728,84" class="hd a" />
      <text x="709" y="70" text-anchor="middle" class="el">reads</text>

      <rect x="740" y="156" width="240" height="104" rx="10" class="bx i" />
      <text x="860" y="186" text-anchor="middle" class="nm">Document preparation</text>
      <text x="860" y="212" text-anchor="middle" class="sb">export, index, lifecycle</text>
      <text x="860" y="236" text-anchor="middle" class="sb">scheduled, in the background</text>
      <path d="M860,154 L860,124" class="ln i" /><polyline points="854,132 860,122 866,132" class="hd i" />
      <text x="868" y="144" class="el">writes</text>
      <path d="M738,240 L700,240 L700,350 L684,350" class="ln i" /><polyline points="692,344 682,350 692,356" class="hd i" />

      <rect x="740" y="296" width="240" height="78" rx="10" class="bx ext" />
      <text x="860" y="326" text-anchor="middle" class="nm">GitLab · Confluence</text>
      <text x="860" y="352" text-anchor="middle" class="sb">approved scopes only</text>
      <path d="M860,294 L860,264" class="ln i" /><polyline points="854,272 860,262 866,272" class="hd i" />
    </g>
  </svg>
</template>

<style scoped>
.app { display: block; width: 100%; height: auto; }
.hdr { font-size: 15px; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; fill: var(--muted); }
.bx { fill: var(--card); stroke-width: 2; }
.bx.a { stroke: var(--blue); }
.bx.i { stroke: var(--green); stroke-dasharray: 7 5; }
.bx.s { stroke: var(--slate); }
.bx.p { stroke: var(--blue); stroke-dasharray: 3 4; }
.bx.ext { stroke: var(--slate); stroke-dasharray: 2 3; }
.api { fill: var(--tint-blue); stroke: var(--blue); stroke-width: 2.5; }
.nm { font-size: 20px; font-weight: 700; fill: var(--text); }
.nm.big { font-size: 23px; }
.sb { font-size: 16.5px; fill: var(--muted); }
.rs { font-size: 18.5px; fill: var(--text); }
.el { font-size: 15px; font-weight: 600; fill: var(--muted); }
.dot { fill: var(--blue); }
.ln { fill: none; stroke-width: 2.2; }
.hd { fill: none; stroke-width: 2.2; stroke-linejoin: round; stroke-linecap: round; }
.ln.a, .hd.a { stroke: var(--blue); }
.ln.i, .hd.i { stroke: var(--green); }
.ln.i { stroke-dasharray: 7 5; }
.ln.s, .hd.s { stroke: var(--slate); }
.ln.p, .hd.p { stroke: var(--blue); }
.ln.p { stroke-dasharray: 3 4; }
.fade { transition: opacity .3s ease; }
.gone { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
</style>
