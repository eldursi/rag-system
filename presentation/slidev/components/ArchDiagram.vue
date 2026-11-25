<script setup lang="ts">
// The architecture diagram of the talk, drawn in the AWS blog style: white background, flat
// official icons with the service name under each icon, thin lines, open arrowheads, black
// numbered circles on the arrows, left-to-right flow, an AWS Cloud group and a dashed Region group.
// Slides 9 to 13 render this component, so the picture never moves between them.
//
// Focus rule (owner, 2026-11-18): the part being discussed gets a thin coloured outline; every
// other node and arrow drops to 40% opacity. Nothing else changes: no blur, no glow, no zoom.
//
// Icons: public/icons/, cut from docs/diagrams/aws-architecture-2026-11-19.svg (AWS Architecture
// Icons, package 07312026). Style rules: docs/research/rag-talks-and-aws-diagram-style-2026-11-18.md.
// Sizes: the viewBox is 1600 wide and the slide shows it about 840 px wide on the 980 px canvas,
// so 28-unit text projects at about 29 px on a 1920 px screen (floor: 24 px).
import { computed } from 'vue'

const props = withDefaults(defineProps<{ scene: string, step?: number }>(), { step: 0 })

type Node = { id: string, x: number, y: number, name: string, sub: string, icon?: string, w: number, ext?: boolean, small?: boolean, lock?: boolean }
const nodes: Node[] = [
  { id: 'backstage', x: 100, y: 200, name: 'Backstage', sub: 'employee asks', icon: 'backstage', w: 200, ext: true },
  { id: 'apigw', x: 360, y: 200, name: 'API Gateway', sub: 'POST /query', icon: 'apigw', w: 200 },
  { id: 'lambda', x: 600, y: 200, name: 'Query Lambda', sub: 'checks, audit log', icon: 'lambda', w: 240 },
  { id: 'bedrock', x: 1100, y: 200, name: 'Bedrock Knowledge Base', sub: 'Claude Haiku 4.5', icon: 'kb', w: 360 },
  { id: 'vectors', x: 1420, y: 200, name: 'S3 Vectors', sub: 'vector index', icon: 's3vectors', w: 190 },
  { id: 'dynamo', x: 736, y: 405, name: 'DynamoDB', sub: 'cap, pause, locks', icon: 'dynamodb', w: 220 },
  { id: 'guard', x: 935, y: 405, name: 'Guardrails', sub: '2 guardrails', icon: 'guardrails', w: 190 },
  { id: 'sfn', x: 360, y: 405, name: 'ExportAll', sub: 'Step Functions', icon: 'stepfunctions', w: 220 },
  { id: 'ingest', x: 1360, y: 440, name: 'IngestAll', sub: 'Step Functions', icon: 'stepfunctions', w: 220 },
  { id: 'sources', x: 100, y: 640, name: 'GitLab,', sub: 'Confluence', w: 190, ext: true },
  { id: 'export', x: 360, y: 640, name: 'Exporters', sub: 'Python Lambdas', icon: 'lambda', w: 240 },
  { id: 'sched', x: 552, y: 405, name: 'Scheduler', sub: '03:00, 12:00', icon: 'eventbridge', w: 156, small: true },
  { id: 'cw', x: 800, y: 262, name: 'CloudWatch', sub: 'audit log', icon: 'logs', w: 160, small: true },
  { id: 'secrets', x: 620, y: 694, name: 'Secrets Manager', sub: '', w: 230, small: true, lock: true },
  { id: 'corpus', x: 1100, y: 640, name: 'S3 bucket', sub: 'pages + metadata', icon: 's3', w: 230 },
]

// Arrows. `path` sets the colour: q = the question path (blue), s = the sync path (green).
// `n` is the label of the numbered circle and `at` is where it sits on the arrow. An arrow with no
// `at` has no circle: it belongs to the step of the arrow next to it.
type Edge = { id: string, d: string, path: 'q' | 's', n: string, at?: [number, number] }
const edges: Edge[] = [
  { id: 'q1', path: 'q', n: '1', d: 'M152,200 L306,200', at: [186, 200] },
  { id: 'q2', path: 'q', n: '2', d: 'M412,200 L546,200', at: [478, 200] },
  { id: 'q3', path: 'q', n: '3', d: 'M710,312 L710,357', at: [676, 334] },
  { id: 'q4', path: 'q', n: '4', d: 'M652,188 L1046,188', at: [900, 188] },
  { id: 'q5', path: 'q', n: '5', d: 'M1152,180 L1366,180', at: [1230, 180] },
  { id: 'q6', path: 'q', n: '6', d: 'M652,216 L905,216 L905,357', at: [905, 305] },
  { id: 'q7', path: 'q', n: '7', d: 'M600,156 L600,134 L100,134 L100,152', at: [540, 134] },
  { id: 'qA', path: 'q', n: '', d: 'M724,262 L764,262' },
  { id: 'sA', path: 's', n: 'A', d: 'M360,517 L360,592', at: [394, 555] },
  { id: 'sB', path: 's', n: 'B', d: 'M152,640 L306,640', at: [186, 640] },
  { id: 'sC', path: 's', n: 'C', d: 'M412,652 L1046,652', at: [760, 652] },
  { id: 'sD', path: 's', n: 'D', d: 'M1324,440 L1160,440 L1160,318', at: [1240, 440] },
  { id: 'sDjob', path: 's', n: 'D', d: 'M1100,592 L1100,318' },
  { id: 'sE', path: 's', n: 'E', d: 'M1152,222 L1366,222', at: [1300, 222] },
  { id: 'sS', path: 's', n: 'A', d: 'M520,405 L440,405' },
  { id: 'sSec', path: 's', n: 'B', d: 'M580,694 L486,694' },
  { id: 'sStart', path: 's', n: 'D', d: 'M440,522 L440,560 L1520,560 L1520,440 L1478,440' },
  { id: 'sF', path: 's', n: 'F', d: 'M412,616 L736,616 L736,521', at: [520, 616] },
]

// Open arrowhead (the AWS preset arrow) at the end of the last segment.
function head(d: string) {
  const pts = [...d.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map(m => [Number(m[1]), Number(m[2])])
  const [x1, y1] = pts[pts.length - 2]
  const [x2, y2] = pts[pts.length - 1]
  const a = Math.atan2(y2 - y1, x2 - x1)
  const L = 16
  const w = 9
  const bx = x2 - L * Math.cos(a)
  const by = y2 - L * Math.sin(a)
  const p = (x: number, y: number) => `${x.toFixed(1)},${y.toFixed(1)}`
  return [p(bx + w * Math.sin(a), by - w * Math.cos(a)), p(x2, y2), p(bx - w * Math.sin(a), by + w * Math.cos(a))].join(' ')
}

// A scene is a list of steps. Step 0 shows the whole part the slide is about; each click narrows
// the focus to 1 arrow. `say` is the caption under the diagram (it repeats the circle's label).
type Step = { nodes?: string[], edges?: string[], n?: string, path?: 'q' | 's', say: string, all?: boolean }
const scenes: Record<string, Step[]> = {
  full: [{ all: true, say: '' }],
  ask1: [
    { nodes: ['backstage', 'apigw', 'lambda', 'dynamo'], edges: ['q1', 'q2', 'q3'], path: 'q', say: 'Steps 1 to 3: the question reaches the Lambda, which checks 2 things first' },
    { nodes: ['backstage', 'apigw'], edges: ['q1'], n: '1', path: 'q', say: 'Backstage sends the question to POST /query' },
    { nodes: ['lambda'], edges: ['q2'], n: '2', path: 'q', say: 'One Lambda function handles every question' },
    { nodes: ['dynamo'], edges: ['q3'], n: '3', path: 'q', say: 'Is the service paused? Is the daily cap reached? If so, stop here' },
  ],
  ask2: [
    { nodes: ['lambda', 'bedrock', 'vectors', 'guard', 'backstage', 'cw'], edges: ['q4', 'q5', 'q6', 'q7', 'qA'], path: 'q', say: 'Steps 4 to 7: find the passages, write the answer, check it, reply' },
    { nodes: ['bedrock', 'guard'], edges: ['q4'], n: '4', path: 'q', say: 'One Bedrock call, RetrieveAndGenerate; a guardrail screens the question' },
    { nodes: ['vectors'], edges: ['q5'], n: '5', path: 'q', say: 'Bedrock finds the 12 closest passages in S3 Vectors and writes a draft' },
    { nodes: ['guard'], edges: ['q6'], n: '6', path: 'q', say: 'The grounding check: a score below 0.7 means a refusal' },
    { nodes: ['backstage', 'cw'], edges: ['q7', 'qA'], n: '7', path: 'q', say: 'The answer goes back with its citations; the audit goes to CloudWatch' },
  ],
  sync1: [
    { nodes: ['sched', 'sfn', 'export', 'sources', 'secrets', 'corpus'], edges: ['sS', 'sA', 'sB', 'sSec', 'sC'], path: 's', say: 'Steps A to C: at 03:00 and 12:00 UTC, copy the pages that changed' },
    { nodes: ['sched', 'sfn', 'export'], edges: ['sS', 'sA'], n: 'A', path: 's', say: 'Scheduler starts ExportAll, which adds a DynamoDB lock and starts each exporter' },
    { nodes: ['sources', 'export', 'secrets'], edges: ['sB', 'sSec'], n: 'B', path: 's', say: 'The exporter reads its token in Secrets Manager, then asks only for what changed' },
    { nodes: ['corpus'], edges: ['sC'], n: 'C', path: 's', say: 'Changed pages go to the S3 bucket; deleted pages are marked deleted' },
  ],
  sync2: [
    { nodes: ['sfn', 'ingest', 'corpus', 'bedrock', 'vectors', 'dynamo', 'export'], edges: ['sStart', 'sD', 'sDjob', 'sE', 'sF'], path: 's', say: 'Steps D to F: ExportAll starts IngestAll, which indexes the pages and records the progress' },
    { nodes: ['sfn', 'ingest', 'corpus', 'bedrock'], edges: ['sStart', 'sD', 'sDjob'], n: 'D', path: 's', say: 'ExportAll starts IngestAll, which starts 1 ingestion job per source' },
    { nodes: ['vectors'], edges: ['sE'], n: 'E', path: 's', say: 'The vectors are stored in the S3 Vectors index' },
    { nodes: ['dynamo', 'export'], edges: ['sF'], n: 'F', path: 's', say: 'IngestAll has the exporter record the watermark in DynamoDB and remove the DynamoDB lock' },
    { all: true, say: 'Both paths meet in 2 places: DynamoDB and the Knowledge Base' },
  ],
}

const steps = computed(() => scenes[props.scene] ?? scenes.full)
const current = computed(() => steps.value[Math.min(props.step, steps.value.length - 1)])
const focusNodes = computed(() => new Set(current.value.all ? [] : current.value.nodes ?? []))
const focusEdges = computed(() => new Set(current.value.all ? [] : current.value.edges ?? []))
const dimmed = computed(() => !current.value.all)
const nodeClass = (id: string) => (dimmed.value && !focusNodes.value.has(id) ? 'dim' : '')
const edgeClass = (id: string) => (dimmed.value && !focusEdges.value.has(id) ? 'dim' : '')
const focusColour = computed(() => (current.value.path === 's' ? '#1D8102' : '#0972D3'))
</script>

<template>
  <div class="arch-wrap">
    <svg class="arch" viewBox="0 0 1600 790" role="img" :aria-label="`Architecture diagram, ${scene}, step ${step}`" font-family="Inter, Helvetica, Arial, sans-serif">
      <rect x="0" y="0" width="1600" height="790" fill="#ffffff" />

      <!-- groups: AWS Cloud (solid) and the Region (dashed), thin lines, label in the corner -->
      <rect x="220" y="34" width="1370" height="748" fill="none" stroke="#232F3E" stroke-width="2" />
      <rect x="220" y="34" width="34" height="34" fill="#232F3E" />
      <text x="266" y="60" style="font-size: 24px" font-weight="600" fill="#232F3E">AWS Cloud</text>
      <rect x="244" y="80" width="1322" height="686" fill="none" stroke="#00A4A6" stroke-width="2" stroke-dasharray="10 7" />
      <text x="262" y="112" style="font-size: 24px" font-weight="600" fill="#00838F">Region eu-west-1</text>

      <!-- arrows -->
      <g v-for="e in edges" :key="e.id" class="edge" :class="edgeClass(e.id)">
        <path :d="e.d" fill="none" :stroke="e.path === 'q' ? '#0972D3' : '#1D8102'" stroke-width="3" stroke-linejoin="round" />
        <polyline :points="head(e.d)" fill="none" :stroke="e.path === 'q' ? '#0972D3' : '#1D8102'" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      </g>

      <!-- nodes: icon, then the name and 1 short line under it -->
      <g v-for="n in nodes.filter(x => !x.small)" :key="n.id" class="node" :class="nodeClass(n.id)">
        <rect :x="n.x - n.w / 2" :y="n.y - 52" :width="n.w" height="168" rx="8" fill="#ffffff" fill-opacity="0" />
        <image v-if="n.icon" :href="`/icons/${n.icon}.svg`" :x="n.x - 36" :y="n.y - 36" width="72" height="72" />
        <g v-else>
          <rect :x="n.x - 30" :y="n.y - 36" width="60" height="72" rx="4" fill="#ffffff" stroke="#545B64" stroke-width="3" />
          <line v-for="k in 4" :key="k" :x1="n.x - 18" :x2="n.x + 18" :y1="n.y - 26 + k * 12" :y2="n.y - 26 + k * 12" stroke="#545B64" stroke-width="3" />
        </g>
        <text :x="n.x" :y="n.y + 70" text-anchor="middle" style="font-size: 28px" font-weight="600" fill="#16191F">{{ n.name }}</text>
        <text :x="n.x" :y="n.y + 102" text-anchor="middle" style="font-size: 26px" :font-weight="n.id === 'sources' ? 600 : 400" :fill="n.id === 'sources' ? '#16191F' : '#414D5C'">{{ n.sub }}</text>
      </g>

      <!-- small nodes: icon 56, name and 1 line at 24 units -->
      <g v-for="n in nodes.filter(x => x.small)" :key="n.id" class="node" :class="nodeClass(n.id)">
        <image v-if="n.icon" :href="`/icons/${n.icon}.svg`" :x="n.x - 28" :y="n.y - 28" width="56" height="56" />
        <g v-if="n.lock" stroke="#DD344C" stroke-width="4" fill="none" stroke-linecap="round">
          <rect :x="n.x - 20" :y="n.y - 6" width="40" height="32" rx="4" fill="#ffffff" />
          <path :d="`M${n.x - 12},${n.y - 6} L${n.x - 12},${n.y - 16} A12,12 0 0 1 ${n.x + 12},${n.y - 16} L${n.x + 12},${n.y - 6}`" />
          <circle :cx="n.x" :cy="n.y + 10" r="3" fill="#DD344C" />
        </g>
        <text :x="n.x" :y="n.y + 54" text-anchor="middle" style="font-size: 24px" font-weight="600" fill="#16191F">{{ n.name }}</text>
        <text v-if="n.sub" :x="n.x" :y="n.y + 82" text-anchor="middle" style="font-size: 24px" fill="#414D5C">{{ n.sub }}</text>
      </g>

      <!-- focus outline: 1 thin coloured rectangle per focused node -->
      <template v-for="n in nodes" :key="`f-${n.id}`">
        <rect v-if="focusNodes.has(n.id)" :x="n.x - n.w / 2" :y="n.y - (n.small ? (n.sub ? 40 : 34) : 52)" :width="n.w" :height="n.small ? (n.sub ? 134 : 104) : 168" rx="8" fill="none" :stroke="focusColour" stroke-width="2.5" />
      </template>

      <!-- numbered circles: black with a bold white label (AWS toolkit rule) -->
      <g v-for="e in edges.filter(x => x.at)" :key="`n-${e.id}`" class="edge" :class="edgeClass(e.id)">
        <circle :cx="e.at?.[0]" :cy="e.at?.[1]" r="19" fill="#232F3E" />
        <text :x="e.at?.[0]" :y="(e.at?.[1] ?? 0) + 9" text-anchor="middle" style="font-size: 26px" font-weight="700" fill="#ffffff">{{ e.n }}</text>
      </g>
    </svg>

    <p v-if="current.say" class="arch-cap">
      <b v-if="current.n" class="cap-n">{{ current.n }}</b>{{ current.say }}
    </p>
    <p v-else class="arch-cap legend">
      <span class="lg"><i class="lg-q" />question path, steps 1 to 7, in seconds</span>
      <span class="lg"><i class="lg-s" />sync path, steps A to F, twice a day</span>
    </p>
  </div>
</template>

<style scoped>
/* Pinned to the same place on every slide that uses it, so the diagram never moves. */
.arch-wrap { position: absolute; top: 84px; left: 0; right: 0; }
.arch {
  display: block;
  width: 840px;
  height: auto;
  margin: 0 auto;
  border: 1px solid #d5dbdb;
}
.node, .edge { transition: opacity .3s ease; }
.dim { opacity: .4; }
.arch-cap { text-align: center; font-size: 20px; margin: 0.55rem 0 0; min-height: 1.6em; }
.cap-n {
  display: inline-flex; align-items: center; justify-content: center;
  width: 1.6rem; height: 1.6rem; margin-right: 0.55rem; border-radius: 999px;
  background: #232F3E; color: #fff; font-size: 17px;
}
.legend { display: flex; gap: 2.2rem; justify-content: center; }
.lg { display: inline-flex; align-items: center; gap: 0.5rem; font-size: 18px; }
.lg i { display: inline-block; width: 2.4rem; height: 0; border-top: 3px solid; }
.lg i.lg-q { border-color: #0972D3; }
.lg i.lg-s { border-color: #1D8102; }
html.dark .arch { border-color: #34404d; }
@media (prefers-reduced-motion: reduce) {
  .node, .edge { transition: none; }
}
</style>
