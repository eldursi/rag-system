<script setup lang="ts">
// The sync of design 69 Shape C (built in slice 69e, D-133; in dev since 2026-11-25; ExportAll took the failure path once on 2026-11-26, IngestAll not run yet), redrawn in the deck style: white
// background, thin navy boxes, 1 AWS icon per concept, open arrowheads, green arrows for the sync
// path, a red dashed arrow for the failure path.
// Source: .scratch/architecture-review-2026-11/design-69-sync-shape-c-v5.md (sections 3 to 6)
// and docs/diagrams/sync-design-69-v5-2026-11-19.svg. Owner wording of 2026-11-19: "Add DynamoDB
// lock", "Remove DynamoDB lock", "publish to SNS OpsAlerts (email)",
// "Record the watermark in DynamoDB".
// part = 'export': ExportAll, 2 branches at the same time. part = 'ingest': IngestAll, 1 source
// at a time, and the data it reads.
// Focus rule (owner, 2026-11-18): the part in focus gets a thin green outline, the rest drops to
// 40% opacity. Step 0 and the last step show the whole drawing (the PDF shows the last step).
// Sizes: viewBox 1840 wide shown at 900 px; 24-unit text projects at about 17 pt at 1920 px, under
// the 24 pt floor. These 2 slides are backup slides (2026-11-25), shown only on request.
// Failure boxes carry a cross and the success box a tick, so red and green never carry the meaning alone.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ part: 'export' | 'ingest', step?: number }>(), { step: 0 })

type Line = { t: string, b?: boolean, i?: boolean, c?: string }
type Box = { x: number, y: number, w: number, h: number, kind: 'task' | 'wait' | 'red' | 'green' | 'choice', icon?: string, lines: Line[], part: string }
type Edge = { d: string, part: string, kind: 'flow' | 'fail' | 'data', label?: string, lx?: number, ly?: number, anchor?: 'start' | 'middle' | 'end', head?: boolean }
type Group = { x: number, y: number, w: number, h: number, label: string, icon?: string, dashed?: boolean, part?: string }

const GREEN = '#1D8102'
const RED = '#D13212'

// ExportAll: 1 branch per source. Row y offsets: GitLab 76, Confluence 426.
function branch(y: number): Box[] {
  return [
    { x: 260, y: y + 56, w: 260, h: 160, kind: 'task', icon: 'dynamodb', part: 'lock', lines: [{ t: 'Add DynamoDB lock', b: true }, { t: '24 h 30 min expiry' }] },
    { x: 545, y: y + 56, w: 230, h: 160, kind: 'task', icon: 'lambda', part: 'lock', lines: [{ t: 'Plan batches', b: true }, { t: 'sized by API calls' }] },
    { x: 1245, y: y + 56, w: 235, h: 160, kind: 'task', icon: 'lambda', part: 'end', lines: [{ t: 'Summarise', b: true }, { t: 'ok or incomplete' }] },
  ]
}
const exportGroups: Group[] = [
  { x: 215, y: 14, w: 1612, h: 790, label: 'ExportAll: Step Functions workflow 1, timeout 24 h', icon: 'stepfunctions' },
  { x: 240, y: 76, w: 1260, h: 336, label: 'GitLab branch: company GitLab, 80 calls a minute', dashed: true },
  { x: 240, y: 432, w: 1260, h: 336, label: 'Confluence branch: Confluence Cloud, 300 calls a minute', dashed: true },
]
const exportBoxes: Box[] = [
  ...branch(76),
  ...branch(432),
  { x: 1528, y: 309, w: 288, h: 156, kind: 'choice', part: 'end', lines: [{ t: 'Any source', b: true }, { t: 'usable?', b: true }] },
  { x: 1540, y: 150, w: 270, h: 92, kind: 'red', part: 'end', lines: [{ t: '✕ no: end without', b: false }, { t: 'IngestAll', b: false }] },
  { x: 1540, y: 560, w: 270, h: 96, kind: 'task', part: 'end', lines: [{ t: 'Start IngestAll', b: true }, { t: 'does not wait' }] },
]
const maps = [76, 432]
const exportEdges: Edge[] = [
  { d: 'M150,410 L196,410 L196,212 L256,212', part: 'lock', kind: 'flow' },
  { d: 'M196,410 L196,568 L256,568', part: 'lock', kind: 'flow' },
  ...maps.flatMap((y): Edge[] => [
    { d: `M520,${y + 136} L541,${y + 136}`, part: 'lock', kind: 'flow' },
    { d: `M775,${y + 136} L796,${y + 136}`, part: 'batch', kind: 'flow' },
    { d: `M1220,${y + 136} L1241,${y + 136}`, part: 'batch', kind: 'flow' },
    { d: `M1010,${y + 216} L1010,${y + 242}`, part: 'batch', kind: 'fail' },
    { d: `M1480,${y + 136} L1508,${y + 136} L1508,387`, part: 'end', kind: 'flow', head: false },
  ]),
  { d: 'M1508,387 L1524,387', part: 'end', kind: 'flow' },
  { d: 'M1672,309 L1672,246', part: 'end', kind: 'flow' },
  { d: 'M1672,465 L1672,556', part: 'end', kind: 'flow', label: 'yes', lx: 1688, ly: 520, anchor: 'start' },
]

// IngestAll and the data column.
const ingestGroups: Group[] = [
  { x: 14, y: 14, w: 1426, h: 792, label: 'IngestAll: Step Functions workflow 2, timeout 24 h', icon: 'stepfunctions' },
  { x: 1468, y: 14, w: 358, h: 792, label: 'Data, in eu-west-1', dashed: true },
]
const ingestBoxes: Box[] = [
  { x: 50, y: 140, w: 380, h: 160, kind: 'task', icon: 'kb', part: 'start', lines: [{ t: 'Start ingestion job', b: true }, { t: 'busy: retry 6 times, skip source' }] },
  { x: 480, y: 140, w: 380, h: 160, kind: 'wait', part: 'start', lines: [{ t: 'Poll the job', b: true }, { t: 'every 60 s' }, { t: 'until it ends' }] },
  { x: 960, y: 140, w: 300, h: 160, kind: 'choice', part: 'result', lines: [{ t: 'Job result?', b: true }] },
  { x: 50, y: 420, w: 320, h: 186, kind: 'green', part: 'result', lines: [{ t: '✓ job complete, export ok', i: true, c: '#1E3A5F' }, { t: 'Record the watermark', b: true }, { t: 'in DynamoDB; remove' }, { t: 'the DynamoDB lock' }] },
  { x: 400, y: 420, w: 320, h: 186, kind: 'task', part: 'result', lines: [{ t: 'export incomplete', i: true, c: '#1E3A5F' }, { t: 'Keep the old watermark', b: true }, { t: 'remove the' }, { t: 'DynamoDB lock' }] },
  { x: 750, y: 420, w: 320, h: 186, kind: 'red', icon: undefined, part: 'result', lines: [{ t: '✕ job failed or stopped', i: true, c: '#1E3A5F' }, { t: 'Publish to SNS', b: true }, { t: 'OpsAlerts (email);' }, { t: 'remove the' }, { t: 'DynamoDB lock' }] },
  { x: 1100, y: 420, w: 320, h: 186, kind: 'red', icon: undefined, part: 'result', lines: [{ t: '✕ job outcome unknown', i: true, c: '#1E3A5F' }, { t: 'Publish to SNS', b: true }, { t: 'OpsAlerts (email);' }, { t: 'keep the lock until' }, { t: 'it expires' }] },
  { x: 480, y: 686, w: 460, h: 100, kind: 'wait', part: 'result', lines: [{ t: 'Next source, even after a failure', b: true }, { t: 'at the end: fail if any failed' }] },
]
const dataNodes = [
  { x: 1647, y: 84, icon: 's3', lines: [{ t: 'S3 bucket', b: true }, { t: 'GitLab: Markdown (.md)' }, { t: 'Confluence: rendered' }, { t: 'HTML (.html)' }] },
  { x: 1647, y: 384, icon: 'kb', lines: [{ t: 'Knowledge Base', b: true }, { t: 'Bedrock parses, chunks' }, { t: 'and embeds' }] },
  { x: 1647, y: 632, icon: 's3vectors', lines: [{ t: 'S3 Vectors', b: true }, { t: 'the vector index' }] },
]
const ingestEdges: Edge[] = [
  { d: 'M430,220 L476,220', part: 'start', kind: 'flow' },
  { d: 'M860,220 L956,220', part: 'start', kind: 'flow' },
  { d: 'M1110,300 L1110,350 L210,350 L210,416', part: 'result', kind: 'flow' },
  { d: 'M560,350 L560,416', part: 'result', kind: 'flow' },
  { d: 'M910,350 L910,416', part: 'result', kind: 'flow' },
  { d: 'M1110,350 L1260,350 L1260,416', part: 'result', kind: 'flow' },
  { d: 'M210,646 L1260,646', part: 'result', kind: 'flow', head: false },
  ...[210, 560, 910, 1260].map((x): Edge => ({ d: `M${x},606 L${x},646`, part: 'result', kind: 'flow', head: false })),
  { d: 'M710,646 L710,682', part: 'result', kind: 'flow' },
  { d: 'M1647,300 L1647,372', part: 'data', kind: 'data' },
  { d: 'M1647,568 L1647,624', part: 'data', kind: 'data' },
]

const say: Record<string, string[]> = {
  export: [
    'Twice a day, ExportAll runs both sources at the same time',
    'Add DynamoDB lock, then plan batches sized by API calls',
    '1 batch at a time; each batch saves a checkpoint every 200 documents',
    'Any usable source starts IngestAll; ExportAll does not wait',
    'First import of 960 projects: about 6 h (assumed). Timeout 24 h, then resume',
  ],
  ingest: [
    'IngestAll indexes 1 source at a time',
    'Start the ingestion job, poll every 60 s; a failed read retries 4 times',
    'Only a complete job and export record the watermark; an unknown outcome holds the lock',
    'Confluence pages are stored as rendered HTML; Bedrock parses them',
    'The DynamoDB lock lasts 24 h 30 min: the 24 h timeout plus a 30 min margin',
  ],
}
const focusOf: Record<string, (string | null)[]> = {
  export: [null, 'lock', 'batch', 'end', null],
  ingest: [null, 'start', 'result', 'data', null],
}

const groups = computed(() => (props.part === 'export' ? exportGroups : ingestGroups))
const boxes = computed(() => (props.part === 'export' ? exportBoxes : ingestBoxes))
const edges = computed(() => (props.part === 'export' ? exportEdges : ingestEdges))
const VH = 820
const s = computed(() => Math.min(props.step, 4))
const focus = computed(() => focusOf[props.part][s.value])
const op = (part?: string) => (!focus.value || !part || part === focus.value ? 1 : 0.4)
const caption = computed(() => say[props.part][s.value])

function stroke(b: Box) {
  if (focus.value && b.part === focus.value && b.kind !== 'red') return GREEN
  return b.kind === 'red' ? RED : b.kind === 'green' ? GREEN : b.kind === 'choice' ? '#B7791F' : '#1E3A5F'
}
function fill(b: Box) {
  return b.kind === 'red' ? '#FDECEA' : b.kind === 'green' ? '#EEF7EC' : b.kind === 'wait' ? '#FFFFFF' : b.kind === 'choice' ? '#FDF3E1' : '#FFFFFF'
}
// Text baselines: under the icon when there is one, otherwise centred in the box.
function textY(b: Box, k: number) {
  const top = b.icon ? b.y + 70 : b.y
  const area = b.icon ? b.h - 70 : b.h
  return top + (area - b.lines.length * 32) / 2 + 24 + k * 32
}
function head(d: string) {
  const pts = [...d.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map(m => [Number(m[1]), Number(m[2])])
  const [x1, y1] = pts[pts.length - 2]
  const [x2, y2] = pts[pts.length - 1]
  const a = Math.atan2(y2 - y1, x2 - x1)
  const bx = x2 - 15 * Math.cos(a)
  const by = y2 - 15 * Math.sin(a)
  const p = (x: number, y: number) => `${x.toFixed(1)},${y.toFixed(1)}`
  return [p(bx + 8 * Math.sin(a), by - 8 * Math.cos(a)), p(x2, y2), p(bx - 8 * Math.sin(a), by + 8 * Math.cos(a))].join(' ')
}
const edgeColour = (e: Edge) => (e.kind === 'fail' ? RED : e.kind === 'data' ? '#1E3A5F' : GREEN)
const diamond = (b: Box) => `${b.x},${b.y + b.h / 2} ${b.x + b.w / 2},${b.y} ${b.x + b.w},${b.y + b.h / 2} ${b.x + b.w / 2},${b.y + b.h}`
</script>

<template>
  <div class="sv-wrap">
    <svg class="sv" :viewBox="`0 0 1840 ${VH}`" role="img" :aria-label="part === 'export' ? 'ExportAll: twice a day, a GitLab branch and a Confluence branch run at the same time. Each adds a DynamoDB lock, plans batches sized by API calls, runs 1 batch at a time with a checkpoint every 200 documents, and summarises. A batch that times out counts as incomplete and the later batches run. Any other batch error stops that source, removes its DynamoDB lock and publishes to SNS OpsAlerts. If any source is usable, IngestAll starts.' : 'IngestAll: 1 source at a time, start the ingestion job, poll it every 60 seconds until it ends (a failed read retries 4 times), then record the watermark, keep the old watermark, or publish to SNS OpsAlerts. Each path removes the DynamoDB lock, except an unknown job outcome, which alerts and keeps the lock until it expires. The data: the S3 bucket holds GitLab Markdown and Confluence rendered HTML; the Knowledge Base parses and embeds them into S3 Vectors.'" font-family="Inter, Helvetica, Arial, sans-serif">
      <rect x="0" y="0" width="1840" :height="VH" fill="#ffffff" />

      <!-- groups: the workflow (solid, Step Functions icon) and the branches or the data (dashed) -->
      <g v-for="(g, i) in groups" :key="`g${i}`" :opacity="g.dashed && part === 'ingest' ? op('data') : 1" class="fade">
        <rect :x="g.x" :y="g.y" :width="g.w" :height="g.h" rx="8" fill="none" :stroke="g.dashed ? '#1E3A5F' : '#232F3E'" stroke-width="2" :stroke-dasharray="g.dashed ? '10 7' : undefined" />
        <image v-if="g.icon" :href="`/icons/${g.icon}.svg`" :x="g.x + 12" :y="g.y + 12" width="40" height="40" />
        <text :x="g.x + (g.icon ? 64 : 20)" :y="g.y + 42" style="font-size: 26px" font-weight="700" :fill="g.dashed ? '#1E3A5F' : '#232F3E'">{{ g.label }}</text>
      </g>

      <!-- ExportAll: the EventBridge schedule and the batch map of each branch -->
      <template v-if="part === 'export'">
        <g :opacity="op('lock')" class="fade">
          <image href="/icons/eventbridge.svg" x="54" y="332" width="72" height="72" />
          <text x="90" y="440" text-anchor="middle" style="font-size: 25px" font-weight="700" fill="#16191F">EventBridge</text>
          <text x="90" y="472" text-anchor="middle" style="font-size: 24px" fill="#1E3A5F">03:00 and</text>
          <text x="90" y="502" text-anchor="middle" style="font-size: 24px" fill="#1E3A5F">12:00 UTC</text>
        </g>
        <g v-for="y in maps" :key="`m${y}`" :opacity="op('batch')" class="fade">
          <rect x="800" :y="y + 56" width="420" height="160" rx="8" fill="#ffffff" :stroke="focus === 'batch' ? GREEN : '#1E3A5F'" stroke-width="2.5" stroke-dasharray="9 6" />
          <image href="/icons/lambda.svg" x="814" :y="y + 66" width="36" height="36" />
          <text x="862" :y="y + 93" style="font-size: 25px" font-weight="700" fill="#16191F">1 batch at a time</text>
          <g v-for="(t, k) in ['batch 1', 'batch 2', 'batch n']" :key="k">
            <rect :x="818 + k * 132" :y="y + 110" width="118" height="54" rx="6" fill="#F4F0FB" stroke="#8C4FFF" stroke-width="2" />
            <text :x="877 + k * 132" :y="y + 145" text-anchor="middle" style="font-size: 24px" fill="#16191F">{{ t }}</text>
          </g>
          <text x="1010" :y="y + 198" text-anchor="middle" style="font-size: 24px" fill="#1E3A5F">checkpoint every 200 documents</text>
          <!-- the failure path of this branch -->
          <rect x="260" :y="y + 246" width="1220" height="76" rx="8" fill="#FDECEA" :stroke="RED" stroke-width="2.5" />
          <image href="/icons/sns.svg" x="276" :y="y + 262" width="44" height="44" />
          <text x="336" :y="y + 276" style="font-size: 24px" font-weight="700" fill="#16191F">A batch times out: it counts as incomplete, the later batches run</text>
          <text x="336" :y="y + 308" style="font-size: 24px" fill="#1E3A5F">✕ Any other error stops the source: remove the lock, email via SNS OpsAlerts</text>
        </g>
      </template>

      <!-- IngestAll: the data column -->
      <template v-else>
        <text x="50" y="108" style="font-size: 25px" fill="#1E3A5F">1 source at a time: GitLab first, then Confluence. Each source runs the same steps.</text>
        <g v-for="(n, i) in dataNodes" :key="`d${i}`" :opacity="op('data')" class="fade">
          <image :href="`/icons/${n.icon}.svg`" :x="n.x - 36" :y="n.y" width="72" height="72" />
          <text v-for="(l, k) in n.lines" :key="k" :x="n.x" :y="n.y + 106 + k * 32" text-anchor="middle" :style="{ fontSize: l.b ? '26px' : '24px' }" :font-weight="l.b ? 700 : 400" :fill="l.b ? '#16191F' : '#1E3A5F'">{{ l.t }}</text>
        </g>
      </template>

      <!-- arrows -->
      <g v-for="(e, i) in edges" :key="`e${i}`" :opacity="op(e.part)" class="fade">
        <path :d="e.d" fill="none" :stroke="edgeColour(e)" stroke-width="3" :stroke-dasharray="e.kind === 'fail' ? '9 6' : e.kind === 'data' ? '9 6' : undefined" stroke-linejoin="round" />
        <polyline v-if="e.head !== false" :points="head(e.d)" fill="none" :stroke="edgeColour(e)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
        <text v-if="e.label" :x="e.lx" :y="e.ly" :text-anchor="e.anchor" style="font-size: 24px" fill="#16191F">{{ e.label }}</text>
      </g>

      <!-- boxes -->
      <g v-for="(b, i) in boxes" :key="`b${i}`" :opacity="op(b.part)" class="fade">
        <polygon v-if="b.kind === 'choice'" :points="diamond(b)" :fill="fill(b)" :stroke="stroke(b)" stroke-width="2.5" />
        <rect v-else :x="b.x" :y="b.y" :width="b.w" :height="b.h" rx="8" :fill="fill(b)" :stroke="stroke(b)" stroke-width="2.5" />
        <image v-if="b.icon" :href="`/icons/${b.icon}.svg`" :x="b.x + b.w / 2 - 28" :y="b.y + 12" width="56" height="56" />
        <text v-for="(l, k) in b.lines" :key="k" :x="b.x + b.w / 2" :y="textY(b, k)" text-anchor="middle" :style="{ fontSize: l.b ? '25px' : '24px' }" :font-weight="l.b ? 700 : 400" :font-style="l.i ? 'italic' : 'normal'" :fill="l.c ?? (l.b ? '#16191F' : '#1E3A5F')">{{ l.t }}</text>
      </g>
    </svg>
    <p class="sv-cap">{{ caption }}</p>
  </div>
</template>

<style scoped>
.sv { display: block; width: 900px; height: auto; margin: 0 auto; max-width: 100%; border: 1px solid var(--deck-muted); }
.sv-cap { text-align: center; font-size: 20px; margin: 0.45rem 0 0; min-height: 1.6em; }
.fade { transition: opacity .3s ease; }
@media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
</style>
