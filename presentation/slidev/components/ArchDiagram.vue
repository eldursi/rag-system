<script setup lang="ts">
// The architecture diagram of the talk, drawn in the AWS blog style: white background, flat
// official icons with the service name under each icon, thin lines, open arrowheads, black
// numbered circles on the arrows, left-to-right flow, an AWS Cloud group and a dashed Region group.
// The architecture slides (overview, 2 question-path slides, 2 sync-path slides) render this
// component, so the picture never moves between them. The overview shows the question path first
// and adds the sync path on its click.
//
// Focus rule (owner, 2026-11-18): the part being discussed gets a thin coloured outline; every
// other node and arrow drops to 40% opacity. Nothing else changes: no blur, no glow, no zoom.
//
// Icons: public/icons/, cut from docs/diagrams/aws-architecture-2026-11-19.svg (AWS Architecture
// Icons, package 07312026). Style rules: docs/research/rag-talks-and-aws-diagram-style-2026-11-18.md.
// Sizes: the viewBox is 1600 wide and the slide shows it 900 px wide on the 980 px canvas (x 0.5625),
// so 30-unit text projects at 24.8 pt on a 1920 px screen (floor: 24 pt). Secondary text is navy, not grey.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ scene: string, step?: number }>(), { step: 0 })

type Node = { id: string, x: number, y: number, name: string, sub: string, name2?: string, above?: string, icon?: string, w: number, ext?: boolean, small?: boolean, lock?: boolean }
const nodes: Node[] = [
  { id: 'backstage', x: 110, y: 180, name: 'Backstage', sub: 'employee asks', icon: 'backstage', w: 216, ext: true },
  { id: 'apigw', x: 376, y: 180, name: 'API Gateway', sub: 'POST /query', icon: 'apigw', w: 204 },
  { id: 'lambda', x: 650, y: 180, name: 'Query Lambda', sub: 'each question', icon: 'lambda', w: 233 },
  { id: 'bedrock', x: 1186, y: 180, name: 'Bedrock', name2: 'Knowledge Base', sub: 'indexes our pages', above: 'Haiku 4.5 writes', icon: 'kb', w: 279 },
  { id: 'vectors', x: 1469, y: 180, name: 'S3 Vectors', sub: 'vector store', icon: 's3vectors', w: 174 },
  { id: 'dynamo', x: 819, y: 395, name: 'DynamoDB', sub: 'cap, pause, locks', icon: 'dynamodb', w: 248 },
  { id: 'guard', x: 1040, y: 395, name: 'Guardrails', sub: '2 guardrails', icon: 'guardrails', w: 173 },
  { id: 'sfn', x: 577, y: 395, name: 'ExportAll', sub: 'Step Functions', icon: 'stepfunctions', w: 216 },
  { id: 'ingest', x: 1420, y: 395, name: 'IngestAll', sub: 'Step Functions', icon: 'stepfunctions', w: 216 },
  { id: 'sources', x: 110, y: 578, name: 'GitLab,', sub: 'Confluence', w: 179, ext: true },
  { id: 'export', x: 450, y: 578, name: 'Exporters', sub: 'Python Lambdas', icon: 'lambda', w: 241 },
  { id: 'sched', x: 333, y: 395, name: 'Scheduler', sub: '', icon: 'eventbridge', w: 161, small: true },
  { id: 'cw', x: 880, y: 242, name: 'CloudWatch', sub: 'audit log', icon: 'logs', w: 190, small: true },
  { id: 'secrets', x: 720, y: 626, name: 'Secrets Manager', sub: '', w: 256, small: true, lock: true },
  { id: 'corpus', x: 1150, y: 578, name: 'S3 bucket', sub: 'pages + metadata', icon: 's3', w: 257 },
]
const SYNC_NODES = new Set(['sfn', 'ingest', 'sources', 'export', 'sched', 'secrets', 'corpus'])

// Arrows. `path` sets the colour: q = the question path (blue), s = the sync path (green, dashed:
// it runs on a schedule, not while someone waits). `n` is the label of the numbered circle and
// `at` is where it sits. An arrow with no `at` belongs to the step of the arrow next to it.
type Edge = { id: string, d: string, path: 'q' | 's', n: string, at?: [number, number] }
const edges: Edge[] = [
  { id: 'q1', path: 'q', n: '1', d: 'M162,180 L322,180', at: [246, 180] },
  { id: 'q2', path: 'q', n: '2', d: 'M428,180 L596,180', at: [506, 180] },
  { id: 'q3', path: 'q', n: '3', d: 'M732,300 L732,357', at: [700, 326] },
  // D-180: the Lambda searches S3 Vectors itself (4, over the top), then 1 Bedrock call writes (5).
  { id: 'q4', path: 'q', n: '4', d: 'M650,142 L650,96 L1469,96 L1469,142', at: [940, 96] },
  { id: 'q5', path: 'q', n: '5', d: 'M702,160 L1132,160', at: [880, 160] },
  { id: 'q6', path: 'q', n: '6', d: 'M702,196 L1010,196 L1010,357', at: [1010, 280] },
  { id: 'q7', path: 'q', n: '7', d: 'M580,300 L580,325 L110,325 L110,302', at: [180, 325] },
  { id: 'qA', path: 'q', n: '', d: 'M764,236 L848,236' },
  { id: 'sA', path: 's', n: 'A', d: 'M520,515 L520,540' },
  { id: 'sB', path: 's', n: 'B', d: 'M162,578 L396,578', at: [296, 578] },
  { id: 'sC', path: 's', n: 'C', d: 'M504,584 L1096,584', at: [950, 584] },
  { id: 'sD', path: 's', n: 'D', d: 'M1384,410 L1210,410 L1210,336', at: [1270, 410] },
  { id: 'sDjob', path: 's', n: 'D', d: 'M1150,540 L1150,336' },
  { id: 'sE', path: 's', n: 'E', d: 'M1238,210 L1415,210', at: [1354, 210] },
  { id: 'sS', path: 's', n: 'A', d: 'M365,395 L523,395', at: [441, 395] },
  { id: 'sSec', path: 's', n: 'B', d: 'M694,640 L578,640' },
  { id: 'sStart', path: 's', n: 'D', d: 'M660,515 L660,525 L1545,525 L1545,395 L1456,395' },
  { id: 'sF', path: 's', n: 'F', d: 'M504,556 L770,556 L770,517', at: [630, 556] },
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
type Step = { nodes?: string[], edges?: string[], n?: string, path?: 'q' | 's', say: string, all?: boolean, only?: 'q' }
const scenes: Record<string, Step[]> = {
  full: [{ all: true, only: 'q', say: '' }, { all: true, say: '' }],
  ask1: [
    { nodes: ['backstage', 'apigw', 'lambda', 'dynamo'], edges: ['q1', 'q2', 'q3'], path: 'q', say: 'Steps 1 to 3: the question reaches the Lambda, which checks 3 things first' },
    { nodes: ['backstage', 'apigw'], edges: ['q1'], n: '1', path: 'q', say: 'Backstage sends the question to POST /query' },
    { nodes: ['lambda'], edges: ['q2'], n: '2', path: 'q', say: 'One Lambda function handles every question' },
    { nodes: ['dynamo'], edges: ['q3'], n: '3', path: 'q', say: 'Paused? Kill switch on? Daily cap reached? If so, stop here' },
  ],
  ask2: [
    { nodes: ['lambda', 'bedrock', 'vectors', 'guard', 'backstage', 'cw'], edges: ['q4', 'q5', 'q6', 'q7', 'qA'], path: 'q', say: 'Steps 4 to 7: find the passages, write the answer, check it, reply' },
    { nodes: ['vectors'], edges: ['q4'], n: '4', path: 'q', say: 'The Lambda searches S3 Vectors itself: 12 passages, by meaning and by keyword' },
    { nodes: ['bedrock', 'guard'], edges: ['q5'], n: '5', path: 'q', say: 'One Bedrock call: a guardrail screens the question, Haiku 4.5 writes a draft' },
    { nodes: ['guard'], edges: ['q6'], n: '6', path: 'q', say: 'Grounding: below 0.7 means a refusal. Then a judge asks: does it answer the question?' },
    { nodes: ['backstage', 'cw'], edges: ['q7', 'qA'], n: '7', path: 'q', say: 'The answer goes back with its citations; the audit goes to CloudWatch' },
  ],
  sync1: [
    { nodes: ['sched', 'sfn', 'export', 'sources', 'secrets', 'corpus'], edges: ['sS', 'sA', 'sB', 'sSec', 'sC'], path: 's', say: 'Steps A to C: at 03:00 and 12:00 UTC, copy the pages that changed' },
    { nodes: ['sched', 'sfn', 'export'], edges: ['sS', 'sA'], n: 'A', path: 's', say: 'Scheduler starts ExportAll, which adds a DynamoDB lock and starts each exporter' },
    { nodes: ['sources', 'export', 'secrets'], edges: ['sB', 'sSec'], n: 'B', path: 's', say: 'The exporter reads its token in Secrets Manager, then asks only for what changed' },
    { nodes: ['corpus'], edges: ['sC'], n: 'C', path: 's', say: 'Changed pages go to the S3 bucket; deleted pages are removed from the bucket' },
  ],
  sync2: [
    { nodes: ['sfn', 'ingest', 'corpus', 'bedrock', 'vectors', 'dynamo', 'export'], edges: ['sStart', 'sD', 'sDjob', 'sE', 'sF'], path: 's', say: 'Steps D to F: ExportAll starts IngestAll, which indexes the pages and records the progress' },
    { nodes: ['sfn', 'ingest', 'corpus', 'bedrock'], edges: ['sStart', 'sD', 'sDjob'], n: 'D', path: 's', say: 'ExportAll starts IngestAll, which starts 1 ingestion job per source' },
    { nodes: ['vectors'], edges: ['sE'], n: 'E', path: 's', say: 'The vectors are stored in the S3 Vectors index' },
    { nodes: ['dynamo', 'export'], edges: ['sF'], n: 'F', path: 's', say: 'IngestAll has the exporter record the watermark in DynamoDB and remove the DynamoDB lock' },
    { all: true, say: 'Both paths meet in 2 places: DynamoDB and S3 Vectors' },
  ],
}

const steps = computed(() => scenes[props.scene] ?? scenes.full)
const current = computed(() => steps.value[Math.min(props.step, steps.value.length - 1)])
const focusNodes = computed(() => new Set(current.value.all ? [] : current.value.nodes ?? []))
const focusEdges = computed(() => new Set(current.value.all ? [] : current.value.edges ?? []))
const dimmed = computed(() => !current.value.all)
// Stage 1 of the overview slide shows only the question path; the sync path appears on the click.
const hidden = (sync: boolean) => current.value.only === 'q' && sync
const nodeClass = (id: string) => (hidden(SYNC_NODES.has(id)) ? 'gone' : dimmed.value && !focusNodes.value.has(id) ? 'dim' : '')
const edgeClass = (id: string) => (hidden(id.startsWith('s')) ? 'gone' : dimmed.value && !focusEdges.value.has(id) ? 'dim' : '')
const syncShown = computed(() => current.value.only !== 'q')
const labels: Record<string, string> = {
  full: 'The architecture: our stacks run in 1 Region, eu-west-1, and the model call stays in the EU. Question path, steps 1 to 7: Backstage, API Gateway, the Query Lambda, which checks DynamoDB and searches S3 Vectors, our vector store, by meaning and by keyword, then Bedrock, where Haiku 4.5 writes the answer, the guardrails, and the audit log in CloudWatch. Sync path, steps A to F: Scheduler, ExportAll, the exporters with tokens in Secrets Manager, the S3 bucket, IngestAll, the Bedrock Knowledge Base, which indexes the pages into S3 Vectors, and DynamoDB.',
  ask1: 'The question path, steps 1 to 3: Backstage, API Gateway and the Query Lambda, which checks the pause switch and the daily cap in DynamoDB before any paid call.',
  ask2: 'The question path, steps 4 to 7: the Lambda searches S3 Vectors, 1 Bedrock call writes a draft, the grounding guardrail checks it, and the answer goes back with citations; the audit goes to CloudWatch.',
  sync1: 'The sync path, steps A to C: Scheduler starts ExportAll, the exporters read only changed pages from GitLab and Confluence with tokens from Secrets Manager, and write them to the S3 bucket.',
  sync2: 'The sync path, steps D to F: IngestAll starts 1 ingestion job per source, the vectors go into S3 Vectors, and the watermark goes into DynamoDB.',
}
const label = computed(() => labels[props.scene] ?? labels.full)
const focusColour = computed(() => (current.value.path === 's' ? '#1D8102' : '#0972D3'))
</script>

<template>
  <div class="arch-wrap">
    <svg class="arch" viewBox="0 0 1600 710" role="img" :aria-label="label" font-family="Inter, Helvetica, Arial, sans-serif">
      <rect x="0" y="0" width="1600" height="710" fill="#ffffff" />

      <!-- groups: AWS Cloud (solid) and the Region (dashed), thin lines, label in the corner -->
      <rect x="220" y="26" width="1370" height="680" fill="none" stroke="#232F3E" stroke-width="2" />
      <rect x="220" y="26" width="34" height="34" fill="#232F3E" />
      <text x="266" y="54" style="font-size: 30px" font-weight="600" fill="#232F3E">AWS Cloud</text>
      <rect x="244" y="72" width="1322" height="628" fill="none" stroke="#00A4A6" stroke-width="2" stroke-dasharray="10 7" />
      <text x="262" y="104" style="font-size: 30px" font-weight="600" fill="#00838F">Region eu-west-1</text>

      <!-- legend, in every scene: blue solid = the question path, green dashed = the sync path -->
      <g>
        <line x1="476" x2="526" y1="44" y2="44" stroke="#0972D3" stroke-width="4" />
        <text x="536" y="54" style="font-size: 30px" fill="#16191F">question path 1 to 7, in seconds</text>
        <g :class="syncShown ? '' : 'gone'" class="node">
          <line x1="1040" x2="1090" y1="44" y2="44" stroke="#1D8102" stroke-width="4" stroke-dasharray="10 6" />
          <text x="1100" y="54" style="font-size: 30px" fill="#16191F">sync path A to F, twice a day</text>
        </g>
      </g>

      <!-- arrows -->
      <g v-for="e in edges" :key="e.id" class="edge" :class="edgeClass(e.id)">
        <path :d="e.d" fill="none" :stroke="e.path === 'q' ? '#0972D3' : '#1D8102'" stroke-width="3" stroke-linejoin="round" :stroke-dasharray="e.path === 's' ? '10 6' : undefined" />
        <polyline :points="head(e.d)" fill="none" :stroke="e.path === 'q' ? '#0972D3' : '#1D8102'" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      </g>

      <!-- nodes: icon, then the name and 1 short line under it (30 units: 24 pt at 1920 px) -->
      <g v-for="n in nodes.filter(x => !x.small)" :key="n.id" class="node" :class="nodeClass(n.id)">
        <image v-if="n.icon" :href="`/icons/${n.icon}.svg`" :x="n.x - 36" :y="n.y - 36" width="72" height="72" />
        <g v-else>
          <rect :x="n.x - 30" :y="n.y - 36" width="60" height="72" rx="4" fill="#ffffff" stroke="#1E3A5F" stroke-width="3" />
          <line v-for="k in 4" :key="k" :x1="n.x - 18" :x2="n.x + 18" :y1="n.y - 26 + k * 12" :y2="n.y - 26 + k * 12" stroke="#1E3A5F" stroke-width="3" />
        </g>
        <text :x="n.x" :y="n.y + 72" text-anchor="middle" style="font-size: 31px" font-weight="600" fill="#16191F">{{ n.name }}</text>
        <text v-if="n.name2" :x="n.x" :y="n.y + 106" text-anchor="middle" style="font-size: 31px" font-weight="600" fill="#16191F">{{ n.name2 }}</text>
        <text v-if="n.above" :x="n.x" :y="n.y - 44" text-anchor="middle" style="font-size: 30px" font-weight="700" fill="#6B40C4">{{ n.above }}</text>
        <text :x="n.x" :y="n.y + (n.name2 ? 140 : 106)" text-anchor="middle" style="font-size: 30px" :font-weight="n.id === 'sources' ? 600 : 400" :fill="n.id === 'sources' ? '#16191F' : '#1E3A5F'">{{ n.sub }}</text>
      </g>

      <!-- small nodes: icon 56, name and 1 line at 30 units -->
      <g v-for="n in nodes.filter(x => x.small)" :key="n.id" class="node" :class="nodeClass(n.id)">
        <image v-if="n.icon" :href="`/icons/${n.icon}.svg`" :x="n.x - 28" :y="n.y - 28" width="56" height="56" />
        <g v-if="n.lock" stroke="#DD344C" stroke-width="4" fill="none" stroke-linecap="round">
          <rect :x="n.x - 20" :y="n.y - 6" width="40" height="32" rx="4" fill="#ffffff" />
          <path :d="`M${n.x - 12},${n.y - 6} L${n.x - 12},${n.y - 16} A12,12 0 0 1 ${n.x + 12},${n.y - 16} L${n.x + 12},${n.y - 6}`" />
          <circle :cx="n.x" :cy="n.y + 10" r="3" fill="#DD344C" />
        </g>
        <text :x="n.x" :y="n.y + 56" text-anchor="middle" style="font-size: 30px" font-weight="600" fill="#16191F">{{ n.name }}</text>
        <text v-if="n.sub" :x="n.x" :y="n.y + 88" text-anchor="middle" style="font-size: 30px" fill="#1E3A5F">{{ n.sub }}</text>
      </g>

      <!-- focus outline: 1 thin coloured rectangle per focused node -->
      <template v-for="n in nodes" :key="`f-${n.id}`">
        <rect v-if="focusNodes.has(n.id)" :x="n.x - n.w / 2" :y="n.y - (n.small ? (n.sub ? 38 : 34) : (n.above ? 76 : 42))" :width="n.w" :height="n.small ? (n.sub ? 138 : 104) : (n.name2 ? (n.above ? 228 : 194) : 160)" rx="8" fill="none" :stroke="focusColour" stroke-width="2.5" />
      </template>

      <!-- numbered circles: black with a bold white label (AWS toolkit rule) -->
      <g v-for="e in edges.filter(x => x.at)" :key="`n-${e.id}`" class="edge" :class="edgeClass(e.id)">
        <circle :cx="e.at?.[0]" :cy="e.at?.[1]" r="22" fill="#232F3E" />
        <text :x="e.at?.[0]" :y="(e.at?.[1] ?? 0) + 10" text-anchor="middle" style="font-size: 30px" font-weight="700" fill="#ffffff">{{ e.n }}</text>
      </g>
    </svg>

    <p v-if="current.say" class="arch-cap">
      <b v-if="current.n" class="cap-n">{{ current.n }}</b>{{ current.say }}
    </p>
    <slot />
  </div>
</template>

<style scoped>
/* Pinned to the same place on every slide that uses it, so the diagram never moves.
   900 px wide: the viewBox is 1600, so x 0.5625; 30-unit text projects at 24.8 pt at 1920 px. */
.arch-wrap { position: absolute; top: 76px; left: 0; right: 0; }
.arch {
  display: block;
  width: 900px;
  height: auto;
  margin: 0 auto;
  border: 1px solid var(--deck-muted);
}
.node, .edge { transition: opacity .3s ease; }
.dim { opacity: .4; }
.gone { opacity: 0; }
.arch-cap { text-align: center; font-size: 20px; margin: 0.45rem 0 0; min-height: 1.5em; }
.cap-n {
  display: inline-flex; align-items: center; justify-content: center;
  width: 1.6rem; height: 1.6rem; margin-right: 0.55rem; border-radius: 999px;
  background: #232F3E; color: #fff; font-size: 17px;
}
@media (prefers-reduced-motion: reduce) {
  .node, .edge { transition: none; }
}
</style>
