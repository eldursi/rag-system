<script setup lang="ts">
// Runtime sequence of one answered question (src/modules/router/router.ts,
// src/implementations/bedrock/converse-generation.ts, src/modules/answering/answer-policy.ts).
// `step` reveals the phases: 0 checks, 1 retrieval, 2 generation, 3 validation and reply.
import { computed } from 'vue'
const props = withDefaults(defineProps<{ step?: number }>(), { step: 99 })

const lanes = [
  { id: 'b', x: 66, name: 'Backstage', sub: 'backend plugin' },
  { id: 'l', x: 210, name: 'Query Lambda', sub: 'via API Gateway' },
  { id: 'd', x: 354, name: 'DynamoDB', sub: 'state' },
  { id: 'r', x: 500, name: 'Bedrock', sub: 'Titan V2 · Haiku' },
  { id: 'v', x: 648, name: 'S3 Vectors', sub: 'index' },
  { id: 'g', x: 792, name: 'Guardrail', sub: 'grounding' },
  { id: 'c', x: 932, name: 'CloudWatch', sub: 'audit' },
]
const X = Object.fromEntries(lanes.map(l => [l.id, l.x]))
type M = { from: string, to: string, t: string, ph: number, opt?: boolean, back?: boolean }
const msgs: M[] = [
  { from: 'b', to: 'l', t: 'POST /query', ph: 0 },
  { from: 'l', to: 'd', t: 'freshness, pause, spend stop, daily count → exit: 503 or 429', ph: 0 },
  { from: 'l', to: 'r', t: 'follow-ups only: rewrite (Converse) → standalone question', ph: 1, opt: true },
  { from: 'l', to: 'r', t: 'embed the question (Titan V2) → query vector', ph: 1 },
  { from: 'l', to: 'v', t: 'hybrid query, deprecated excluded → up to 12 passages', ph: 1 },
  { from: 'l', to: 'r', t: 'Converse with guardrail → cited draft, or blocked', ph: 2 },
  { from: 'l', to: 'l', t: 'citation check (code) → unknown or no marker: refusal', ph: 3 },
  { from: 'l', to: 'g', t: 'ApplyGuardrail → score; below 0.7: refusal', ph: 3 },
  { from: 'l', to: 'r', t: 'non-answer check → NO_ANSWER: refusal', ph: 3 },
  { from: 'l', to: 'c', t: 'audit record → write fails: 502, no answer', ph: 3 },
  { from: 'l', to: 'b', t: 'answer, citations, index freshness · or refusal', ph: 3, back: true },
]
const Y0 = 82
const DY = 31
const H = Y0 + msgs.length * DY + 6
const rows = computed(() => msgs.map((m, i) => ({ ...m, y: Y0 + i * DY + 14, x1: X[m.from], x2: X[m.to] })))
const shown = (ph: number) => ph <= props.step
function head(x1: number, x2: number, y: number) {
  const s = x2 > x1 ? -1 : 1
  return `${x2 + s * 10},${y - 5} ${x2},${y} ${x2 + s * 10},${y + 5}`
}
</script>

<template>
  <svg class="seq" :viewBox="`0 0 1000 ${H}`" role="img" aria-label="Normal path of one question; early exits are noted on each step: Backstage posts to the query Lambda; the Lambda checks pause, freshness, spend stop and the daily count in DynamoDB; rewrites a follow-up with Converse; embeds the question with Titan V2; runs a hybrid query on S3 Vectors for up to 12 passages with deprecated pages excluded; calls Converse with the guardrail; checks citations in code, refusing an unknown or missing marker; calls ApplyGuardrail for a grounding score of at least 0.7; runs the non-answer check, which fails open; writes the audit record, and a failed write returns no answer; then returns the answer, citations and index freshness, or a refusal." font-family="Inter, Helvetica, Arial, sans-serif">
    <g v-for="l in lanes" :key="l.id">
      <rect :x="l.x - 62" y="4" width="124" height="54" rx="8" class="hb" :class="{ hl: l.id === 'l' }" />
      <text :x="l.x" y="27" text-anchor="middle" class="hn">{{ l.name }}</text>
      <text :x="l.x" y="48" text-anchor="middle" class="hs">{{ l.sub }}</text>
      <line :x1="l.x" :x2="l.x" y1="60" :y2="H" class="life" />
    </g>
    <g v-for="(m, i) in rows" :key="i" class="msg" :class="{ gone: !shown(m.ph), opt: m.opt, back: m.back }">
      <template v-if="m.from !== m.to">
        <line :x1="m.x1" :x2="m.x2 + (m.x2 > m.x1 ? -1 : 1)" :y1="m.y" :y2="m.y" class="ml" />
        <polyline :points="head(m.x1, m.x2, m.y)" class="mh" />
      </template>
      <path v-else :d="`M${m.x1},${m.y - 6} L${m.x1 + 26},${m.y - 6} L${m.x1 + 26},${m.y + 6} L${m.x1 + 4},${m.y + 6}`" class="ml" fill="none" />
      <text :x="m.back ? 74 : m.from === m.to ? m.x1 + 34 : m.x1 + 10" :y="m.y - 6" class="mt">{{ m.t }}</text>
    </g>
  </svg>
</template>

<style scoped>
.seq { display: block; width: 100%; height: auto; }
.hb { fill: var(--card); stroke: var(--slate); stroke-width: 1.8; }
.hb.hl { stroke: var(--blue); stroke-width: 2.6; fill: var(--tint-blue); }
.hn { font-size: 16.5px; font-weight: 750; fill: var(--text); }
.hs { font-size: 14px; fill: var(--muted); }
.life { stroke: var(--line); stroke-width: 1.5; stroke-dasharray: 4 4; }
.ml { stroke: var(--blue); stroke-width: 2.2; }
.mh { fill: none; stroke: var(--blue); stroke-width: 2.2; stroke-linejoin: round; }
.opt .ml { stroke-dasharray: 6 4; }
.back .ml, .back .mh { stroke: var(--green); }
.mt { font-size: 16.5px; font-weight: 600; fill: var(--text); paint-order: stroke; stroke: var(--page); stroke-width: 5px; stroke-linejoin: round; }
.msg { transition: opacity .3s ease; }
.gone { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .msg { transition: none; } }
</style>
