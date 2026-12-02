<script setup lang="ts">
// The AWS solution architecture, drawn once with the real services and their calls.
// Each slide passes a `focus`: the services of that stage stay at full strength and the rest fade.
//   all     - overview (section 02) and the assembled architecture (section 06)
//   ingest  - document ingestion: Scheduler, ExportSource, exporters, Secrets Manager, S3 corpus
//   index   - document indexing: SQS queue, IngestSource, Knowledge Base ingestion job, S3 Vectors
//   query   - question answering: API Gateway, query Lambda, Bedrock runtime, guardrails, index
// `step` (overview only): 0 = question path, 1 = plus document preparation, 2 = plus operations.
// Positions never change between focuses, so the audience keeps one map.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ focus?: 'all' | 'ingest' | 'index' | 'query', step?: number }>(), { focus: 'all', step: 99 })

type N = { id: string, x: number, y: number, name: string, sub: string, icon?: string, ext?: boolean, g: 'q' | 'p' | 'x' | 'o' }
// g: q = question path, p = document preparation, x = shared by both, o = operations
const nodes: N[] = [
  { id: 'backstage', x: 64, y: 54, name: 'Backstage', sub: 'plugin', icon: 'backstage', ext: true, g: 'q' },
  { id: 'apigw', x: 210, y: 54, name: 'API Gateway', sub: 'POST /query', icon: 'apigw', g: 'q' },
  { id: 'lambda', x: 356, y: 54, name: 'Query Lambda', sub: 'orchestrates', icon: 'lambda', g: 'q' },
  { id: 'runtime', x: 630, y: 54, name: 'Bedrock runtime', sub: 'Titan V2 · Haiku 4.5', icon: 'model', g: 'q' },
  { id: 'guard', x: 872, y: 54, name: 'Guardrails', sub: 'screen · mask · ground', icon: 'guardrails', g: 'q' },
  { id: 'dynamo', x: 222, y: 206, name: 'DynamoDB', sub: 'limits, sessions, locks', icon: 'dynamodb', g: 'x' },
  { id: 'logs', x: 368, y: 206, name: 'CloudWatch', sub: 'audit records', icon: 'logs', g: 'q' },
  { id: 'secrets', x: 490, y: 206, name: 'Secrets', sub: 'Manager', g: 'p' },
  { id: 'vectors', x: 640, y: 206, name: 'S3 Vectors', sub: 'hybrid index', icon: 's3vectors', g: 'x' },
  { id: 'alarms', x: 872, y: 206, name: 'Alarms, budgets', sub: 'SNS email', icon: 'sns', g: 'o' },
  { id: 'sources', x: 64, y: 350, name: 'GitLab', sub: 'Confluence', ext: true, g: 'p' },
  { id: 'sched', x: 210, y: 350, name: 'Scheduler', sub: '03:00, 12:00', icon: 'eventbridge', g: 'p' },
  { id: 'export', x: 344, y: 350, name: 'ExportSource', sub: 'per source', icon: 'stepfunctions', g: 'p' },
  { id: 'exporters', x: 490, y: 350, name: 'Exporters', sub: 'Lambda', icon: 'lambda', g: 'p' },
  { id: 'corpus', x: 616, y: 350, name: 'S3 bucket', sub: 'documents', icon: 's3', g: 'p' },
  { id: 'kb', x: 752, y: 350, name: 'Knowledge', sub: 'Base job', icon: 'kb', g: 'p' },
  { id: 'ingest', x: 900, y: 350, name: 'IngestSource', sub: 'per request', icon: 'stepfunctions', g: 'p' },
]

// Arrows: q = question path (solid), p = document preparation (dashed).
type E = { id: string, d: string, k: 'q' | 'p', lab?: string, at?: [number, number], anchor?: 'start' | 'middle' | 'end' }
const edges: E[] = [
  { id: 'q-in', k: 'q', d: 'M114,54 L180,54' },
  { id: 'q-api', k: 'q', d: 'M240,54 L326,54' },
  { id: 'q-rt', k: 'q', d: 'M386,46 L600,46', lab: 'embed · 2-3 Converse calls', at: [490, 36] },
  { id: 'q-gr', k: 'q', d: 'M356,22 L356,8 L872,8 L872,22', lab: 'ApplyGuardrail: grounding', at: [748, 28] },
  { id: 'q-vec', k: 'q', d: 'M386,64 L524,64 L524,206 L608,206', lab: 'hybrid query', at: [532, 150], anchor: 'start' },
  { id: 'q-ddb', k: 'q', d: 'M340,124 L222,124 L222,174' },
  { id: 'q-log', k: 'q', d: 'M368,124 L368,174' },
  { id: 'p-src', k: 'p', d: 'M64,316 L64,296 L466,296 L466,318', lab: 'reads approved scopes', at: [292, 290], anchor: 'start' },
  { id: 'p-sec', k: 'p', d: 'M490,256 L490,318' },
  { id: 'p-sch', k: 'p', d: 'M240,350 L314,350' },
  { id: 'p-exp', k: 'p', d: 'M374,350 L460,350' },
  { id: 'p-cor', k: 'p', d: 'M520,350 L586,350' },
  { id: 'p-kb', k: 'p', d: 'M646,350 L722,350', lab: 'reads', at: [684, 340] },
  { id: 'p-job', k: 'p', d: 'M870,350 L782,350', lab: 'starts', at: [826, 340] },
  { id: 'p-vec', k: 'p', d: 'M752,318 L752,206 L672,206', lab: 'chunks, embeds', at: [760, 300], anchor: 'start' },
  { id: 'p-start', k: 'p', d: 'M344,420 L344,444 L900,444 L900,422', lab: 'ingestion request via SQS', at: [622, 438] },
]

const QN = new Set(['backstage', 'apigw', 'lambda', 'runtime', 'guard', 'logs', 'dynamo', 'vectors'])
const IN = new Set(['sources', 'sched', 'export', 'exporters', 'corpus', 'secrets', 'dynamo'])
const XN = new Set(['corpus', 'kb', 'ingest', 'vectors', 'export', 'dynamo'])
const QE = new Set(['q-in', 'q-api', 'q-rt', 'q-gr', 'q-vec', 'q-ddb', 'q-log'])
const IE = new Set(['p-src', 'p-sec', 'p-sch', 'p-exp', 'p-cor'])
const XE = new Set(['p-kb', 'p-job', 'p-vec', 'p-start'])

const lit = (id: string, isEdge: boolean) => {
  if (props.focus === 'query') return (isEdge ? QE : QN).has(id)
  if (props.focus === 'ingest') return (isEdge ? IE : IN).has(id)
  if (props.focus === 'index') return (isEdge ? XE : XN).has(id)
  return true
}
const visible = (g: string, isEdgeP: boolean) => {
  if (props.focus !== 'all') return true
  if (props.step <= 0) return g === 'q' || g === 'x' || (isEdgeP === false && g === 'q')
  if (props.step === 1) return g !== 'o'
  return true
}
const nodeCls = (n: N) => [!visible(n.g, false) ? 'gone' : '', !lit(n.id, false) ? 'dim' : '']
const edgeCls = (e: E) => [!visible(e.k === 'q' ? 'q' : 'p', e.k === 'p') ? 'gone' : '', !lit(e.id, true) ? 'dim' : '']

function head(d: string) {
  const pts = [...d.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map(m => [Number(m[1]), Number(m[2])])
  const [x1, y1] = pts[pts.length - 2]
  const [x2, y2] = pts[pts.length - 1]
  const a = Math.atan2(y2 - y1, x2 - x1)
  const L = 12, w = 6.5
  const bx = x2 - L * Math.cos(a), by = y2 - L * Math.sin(a)
  const p = (x: number, y: number) => `${x.toFixed(1)},${y.toFixed(1)}`
  return [p(bx + w * Math.sin(a), by - w * Math.cos(a)), p(x2, y2), p(bx - w * Math.sin(a), by + w * Math.cos(a))].join(' ')
}

const label = computed(() => 'AWS solution architecture in eu-west-1. Question path: Backstage plugin, API Gateway, query Lambda, which uses DynamoDB for limits and sessions, Bedrock runtime for the Titan V2 embedding, the Converse call to Claude Haiku 4.5 with a guardrail, a Converse non-answer check and, for follow-ups, a Converse rewrite, a separate ApplyGuardrail grounding check, an S3 Vectors hybrid query, and CloudWatch audit records. Document preparation: 2 schedules, one per source, at 03:00 and 12:00 UTC each start an ExportSource execution, whose exporter Lambda reads GitLab or Confluence with tokens from Secrets Manager and writes documents to an S3 bucket. Each finished export sends one request through an SQS queue and a consumer Lambda, which starts an IngestSource execution. It starts a Knowledge Base ingestion job that chunks and embeds the documents into S3 Vectors. DynamoDB holds locks and sync state. Alarms and budgets notify by SNS email.')
</script>

<template>
  <svg class="aws" viewBox="0 0 1000 452" role="img" :aria-label="label" font-family="Inter, Helvetica, Arial, sans-serif">
    <defs>
      <marker id="lockdef" />
    </defs>
    <rect x="128" y="0" width="870" height="450" rx="8" class="region" />
    <text x="138" y="20" class="reg-t">AWS · eu-west-1</text>

    <g v-for="e in edges" :key="e.id" class="edge" :class="[edgeCls(e), e.k]">
      <path :d="e.d" fill="none" class="ln" />
      <polyline :points="head(e.d)" fill="none" class="hd" />
      <text v-if="e.lab" :x="e.at?.[0]" :y="e.at?.[1]" :text-anchor="e.anchor ?? 'middle'" class="el">{{ e.lab }}</text>
    </g>

    <g v-for="n in nodes" :key="n.id" class="node" :class="nodeCls(n)">
      <rect v-if="n.ext" :x="n.x - 58" :y="n.y - 32" width="116" height="102" rx="8" class="ext" />
      <rect v-if="n.icon" :x="n.x - 26" :y="n.y - 26" width="52" height="52" rx="6" class="ibg" />
      <image v-if="n.icon" :href="`/icons/${n.icon}.svg`" :x="n.x - 24" :y="n.y - 24" width="48" height="48" />
      <g v-else-if="n.id === 'secrets'" class="lock">
        <rect :x="n.x - 15" :y="n.y - 14" width="30" height="24" rx="3" />
        <path :d="`M${n.x - 9},${n.y - 14} L${n.x - 9},${n.y - 21} A9,9 0 0 1 ${n.x + 9},${n.y - 21} L${n.x + 9},${n.y - 14}`" />
      </g>
      <text :x="n.x" :y="n.y + (n.icon ? 44 : n.id === 'secrets' ? 34 : 6)" text-anchor="middle" class="nm">{{ n.name }}</text>
      <text v-if="n.sub" :x="n.x" :y="n.y + (n.icon ? 64 : n.id === 'secrets' ? 54 : 30)" text-anchor="middle" :class="(n.ext && !n.icon) || n.id === 'secrets' ? 'nm' : 'sb'">{{ n.sub }}</text>
    </g>
  </svg>
</template>

<style scoped>
.aws { display: block; width: 100%; height: auto; }
.region { fill: none; stroke: var(--slate); stroke-width: 1.5; stroke-dasharray: 8 5; }
.reg-t { font-size: 15px; font-weight: 700; fill: var(--muted); }
.ext { fill: var(--card); stroke: var(--slate); stroke-width: 1.5; }
.nm { font-size: 20px; font-weight: 700; fill: var(--text); }
.sb { font-size: 17px; fill: var(--muted); }
.el { font-size: 16px; font-weight: 600; fill: var(--muted); }
.ln { stroke-width: 2.2; stroke-linejoin: round; }
.hd { stroke-width: 2.2; stroke-linejoin: round; stroke-linecap: round; }
.q .ln, .q .hd { stroke: var(--blue); }
.p .ln { stroke: var(--green); stroke-dasharray: 7 5; }
.p .hd { stroke: var(--green); }
.lock rect, .lock path { fill: none; stroke: #dd344c; stroke-width: 2.6; }
.ibg { fill: transparent; }
html.dark .ibg { fill: #eef2f7; }
.node, .edge { transition: opacity .3s ease; }
.dim { opacity: .22; }
.gone { opacity: 0; }
@media (prefers-reduced-motion: reduce) { .node, .edge { transition: none; } }
</style>
