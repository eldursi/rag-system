<script setup lang="ts">
// The 2 sync machines: `part="export"` draws ExportSource (1 execution per source), `part="ingest"` draws
// IngestSource and the data it reads.
// Source: infra/constructs/export-source-construct.ts and ingest-source-construct.ts (ADR-0022, ADR-0023);
// the synthesized templates are the source of truth. Reference drawing: docs/assets/diagrams/sync-architecture.png.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ part: 'export' | 'ingest', step?: number }>(), { step: 0 })

type Line = { t: string, b?: boolean, i?: boolean, c?: string }
type Box = { x: number, y: number, w: number, h: number, kind: 'task' | 'wait' | 'red' | 'green' | 'choice', icon?: string, lines: Line[], part: string }
type Edge = { d: string, part: string, kind: 'flow' | 'fail' | 'data', label?: string, lx?: number, ly?: number, anchor?: 'start' | 'middle' | 'end', head?: boolean }
type Group = { x: number, y: number, w: number, h: number, label: string, icon?: string, dashed?: boolean, part?: string }

const GREEN = '#1D8102'
const RED = '#D13212'

// ExportSource: 1 independent execution per source, no barrier between them. Row y offsets: GitLab 76, Confluence 432.
function branch(y: number): Box[] {
  return [
    { x: 260, y: y + 56, w: 200, h: 160, kind: 'task', icon: 'dynamodb', part: 'lock', lines: [{ t: 'AddLock', b: true }, { t: 'after Route' }] },
    { x: 1070, y: y + 56, w: 200, h: 160, kind: 'task', icon: 'lambda', part: 'end', lines: [{ t: 'Cleanup', b: true }, { t: 'removed scopes' }] },
    { x: 1295, y: y + 56, w: 190, h: 160, kind: 'task', part: 'end', lines: [{ t: 'Completion', b: true }, { t: 'evaluate the' }, { t: 'outcome' }] },
    { x: 1510, y: y + 56, w: 300, h: 160, kind: 'green', icon: 'sqs', part: 'end', lines: [{ t: 'SendIngestionRequest', b: true }, { t: 'if ok or incomplete' }] },
  ]
}
const exportGroups: Group[] = [
  { x: 215, y: 14, w: 1612, h: 790, label: 'ExportSource: 1 reusable definition, 1 independent execution per source, timeout 24 h', icon: 'stepfunctions' },
  { x: 240, y: 76, w: 1560, h: 336, label: 'GitLab execution: company GitLab, 1 child per project', dashed: true },
  { x: 240, y: 432, w: 1560, h: 336, label: 'Confluence execution: Confluence Cloud, 1 child per space', dashed: true },
]
const exportBoxes: Box[] = [
  ...branch(76),
  ...branch(432),
]
const maps = [76, 432]
const exportEdges: Edge[] = [
  { d: 'M150,410 L196,410 L196,212 L256,212', part: 'lock', kind: 'flow' },
  { d: 'M196,410 L196,568 L256,568', part: 'lock', kind: 'flow' },
  ...maps.flatMap((y): Edge[] => [
    { d: `M460,${y + 136} L481,${y + 136}`, part: 'lock', kind: 'flow' },
    { d: `M1045,${y + 136} L1066,${y + 136}`, part: 'map', kind: 'flow' },
    { d: `M1270,${y + 136} L1291,${y + 136}`, part: 'end', kind: 'flow' },
    { d: `M1485,${y + 136} L1506,${y + 136}`, part: 'end', kind: 'flow' },
  ]),
]

// IngestSource and the data column.
const ingestGroups: Group[] = [
  { x: 14, y: 14, w: 1426, h: 792, label: 'IngestSource: 1 execution per ingestion request, timeout 24 h', icon: 'stepfunctions' },
  { x: 1468, y: 14, w: 358, h: 792, label: 'Data, in eu-west-1', dashed: true },
]
const ingestBoxes: Box[] = [
  { x: 50, y: 140, w: 280, h: 160, kind: 'task', icon: 'lambda', part: 'start', lines: [{ t: 'Accept request', b: true }, { t: 'check; take over lock' }] },
  { x: 365, y: 140, w: 280, h: 160, kind: 'task', icon: 'kb', part: 'start', lines: [{ t: 'Reconcile, start', b: true }, { t: 'Knowledge Base busy:' }, { t: 'wait 300 s' }] },
  { x: 680, y: 140, w: 280, h: 160, kind: 'wait', part: 'start', lines: [{ t: 'Wait and poll', b: true }, { t: 'GetJob every 60 s' }, { t: 'RenewLock' }] },
  { x: 1010, y: 140, w: 300, h: 160, kind: 'choice', part: 'result', lines: [{ t: 'Job result?', b: true }] },
  { x: 50, y: 420, w: 320, h: 186, kind: 'green', part: 'result', lines: [{ t: '✓ job complete, export ok', i: true, c: '#1E3A5F' }, { t: 'CommitIngestion', b: true }, { t: 'commit and release' }, { t: 'in 1 transaction,' }, { t: 'then PublishHeartbeat' }] },
  { x: 400, y: 420, w: 320, h: 186, kind: 'task', part: 'result', lines: [{ t: 'export incomplete', i: true, c: '#1E3A5F' }, { t: 'Keep the old', b: true }, { t: 'last complete sync;' }, { t: 'release the lock;' }, { t: 'no email' }] },
  { x: 750, y: 420, w: 320, h: 186, kind: 'red', icon: undefined, part: 'result', lines: [{ t: '✕ job failed or stopped', i: true, c: '#1E3A5F' }, { t: 'Release the lock', b: true }, { t: 'Publish to SNS' }, { t: 'OpsAlerts (email):' }, { t: 'ingest failed' }] },
  { x: 1100, y: 420, w: 320, h: 186, kind: 'red', icon: undefined, part: 'result', lines: [{ t: '✕ start unresolved', i: true, c: '#1E3A5F' }, { t: 'Email after 10', b: true }, { t: 'checks (SNS);' }, { t: 'the lock stays' }, { t: 'for the Owner' }] },
  { x: 380, y: 686, w: 680, h: 100, kind: 'wait', part: 'start', lines: [{ t: 'The queue consumer starts each run', b: true }, { t: 'a duplicate request starts nothing' }] },
]
const dataNodes = [
  { x: 1647, y: 84, icon: 's3', lines: [{ t: 'S3 corpus bucket', b: true }, { t: 'GitLab: Markdown (.md)' }, { t: 'Confluence: rendered' }, { t: 'HTML (.html)' }] },
  { x: 1647, y: 384, icon: 'kb', lines: [{ t: 'Knowledge Base', b: true }, { t: '2 S3 data sources;' }, { t: '1 active job at a time' }] },
  { x: 1647, y: 632, icon: 's3vectors', lines: [{ t: 'S3 Vectors', b: true }, { t: 'the vector index' }] },
]
const ingestEdges: Edge[] = [
  { d: 'M330,220 L361,220', part: 'start', kind: 'flow' },
  { d: 'M645,220 L676,220', part: 'start', kind: 'flow' },
  { d: 'M960,220 L1006,220', part: 'start', kind: 'flow' },
  { d: 'M1160,300 L1160,350 L210,350 L210,416', part: 'result', kind: 'flow' },
  { d: 'M560,350 L560,416', part: 'result', kind: 'flow' },
  { d: 'M910,350 L910,416', part: 'result', kind: 'flow' },
  { d: 'M1160,350 L1260,350 L1260,416', part: 'result', kind: 'flow' },
  { d: 'M1647,300 L1647,372', part: 'data', kind: 'data' },
  { d: 'M1647,568 L1647,624', part: 'data', kind: 'data' },
]

const say: Record<string, string[]> = {
  export: [
    'Twice a day, each source starts its own ExportSource execution; GitLab does not wait for Confluence',
    'Route picks the source exporter; AddLock takes the source lock in DynamoDB',
    'ExportScopes: 1 child per scope; each round checks the deadline, calls the exporter, waits on a Retry-After',
    'After cleanup, each source sends its own ingestion request; interrupted releases the lock, failed also emails',
    'Each child stops before the 24 h timeout; unfinished scopes resume from their checkpoint next run',
  ],
  ingest: [
    'The queue consumer starts 1 IngestSource execution per request; ingestion jobs of the 2 sources run one after the other',
    'Take over the lock, start the job, wait and poll; a busy Knowledge Base waits 300 s',
    'Only a complete job after a complete export commits the last complete sync; an unresolved start holds the lock',
    'Confluence pages are stored as rendered HTML; Bedrock parses them',
    'Lock expiry does not let a new export take the lock; the Owner recovers it',
  ],
}
const focusOf: Record<string, (string | null)[]> = {
  export: [null, 'lock', 'map', 'end', null],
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
    <svg class="sv light-art" :viewBox="`0 0 1840 ${VH}`" role="img" :aria-label="part === 'export' ? 'ExportSource: twice a day, 2 schedules start 2 independent executions of 1 definition, one for GitLab and one for Confluence, with no barrier between them. Each routes to its exporter, adds a DynamoDB lock, and runs a Distributed Map with 1 child per project or space. Each child checks the deadline, exports a round, waits on a Retry-After and repeats. Then it cleans up removed scopes and evaluates the outcome. An ok or incomplete export sends 1 SQS ingestion request. Interrupted releases the lock without email; failed drains if needed, releases the lock and publishes to SNS OpsAlerts.' : 'IngestSource: a queue consumer starts 1 execution per request, named source and export id. It takes over the lock, reconciles, starts the Knowledge Base ingestion job (a busy Knowledge Base waits 300 seconds), then waits and polls every 60 seconds while renewing the lock. A complete job after a complete export commits the last complete sync and releases the lock in 1 transaction, then publishes a heartbeat. An incomplete export releases the lock without email. A failed job releases the lock and emails. A start unresolved after 10 checks emails and keeps the lock for the Owner. The data: the S3 bucket holds GitLab Markdown and Confluence rendered HTML; the Knowledge Base, with 2 data sources and 1 active job at a time, parses and embeds them into S3 Vectors.'" font-family="Inter, Helvetica, Arial, sans-serif">
      <rect x="0" y="0" width="1840" :height="VH" fill="#ffffff" />

      <!-- groups: the workflow (solid, Step Functions icon) and the branches or the data (dashed) -->
      <g v-for="(g, i) in groups" :key="`g${i}`" :opacity="g.dashed && part === 'ingest' ? op('data') : 1" class="fade">
        <rect :x="g.x" :y="g.y" :width="g.w" :height="g.h" rx="8" fill="none" :stroke="g.dashed ? '#1E3A5F' : '#232F3E'" stroke-width="2" :stroke-dasharray="g.dashed ? '10 7' : undefined" />
        <image v-if="g.icon" :href="`/icons/${g.icon}.svg`" :x="g.x + 12" :y="g.y + 12" width="40" height="40" />
        <text :x="g.x + (g.icon ? 64 : 20)" :y="g.y + 42" style="font-size: 26px" font-weight="700" :fill="g.dashed ? '#1E3A5F' : '#232F3E'">{{ g.label }}</text>
      </g>

      <!-- ExportSource: the 2 EventBridge schedules and the scope map of each execution -->
      <template v-if="part === 'export'">
        <g :opacity="op('lock')" class="fade">
          <image href="/icons/eventbridge.svg" x="54" y="332" width="72" height="72" />
          <text x="90" y="440" text-anchor="middle" style="font-size: 25px" font-weight="700" fill="#16191F">EventBridge</text>
          <text x="90" y="472" text-anchor="middle" style="font-size: 24px" fill="#1E3A5F">1 schedule</text>
          <text x="90" y="502" text-anchor="middle" style="font-size: 24px" fill="#1E3A5F">per source</text>
          <text x="90" y="532" text-anchor="middle" style="font-size: 24px" fill="#1E3A5F">03:00, 12:00</text>
          <text x="90" y="562" text-anchor="middle" style="font-size: 24px" fill="#1E3A5F">UTC</text>
        </g>
        <g v-for="y in maps" :key="`m${y}`" :opacity="op('map')" class="fade">
          <rect x="485" :y="y + 56" width="560" height="160" rx="8" fill="#ffffff" :stroke="focus === 'map' ? GREEN : '#1E3A5F'" stroke-width="2.5" stroke-dasharray="9 6" />
          <image href="/icons/stepfunctions.svg" x="499" :y="y + 66" width="36" height="36" />
          <text x="547" :y="y + 93" style="font-size: 25px" font-weight="700" fill="#16191F">ExportScopes: Distributed Map</text>
          <g v-for="(t, k) in ['scope 1', 'scope 2', 'scope n']" :key="k">
            <rect :x="519 + k * 160" :y="y + 110" width="140" height="54" rx="6" fill="#F4F0FB" stroke="#8C4FFF" stroke-width="2" />
            <text :x="589 + k * 160" :y="y + 145" text-anchor="middle" style="font-size: 24px" fill="#16191F">{{ t }}</text>
          </g>
          <text x="765" :y="y + 198" text-anchor="middle" style="font-size: 24px" fill="#1E3A5F">child: deadline, export, wait, repeat</text>
        </g>
        <g v-for="y in maps" :key="`f${y}`" :opacity="op('end')" class="fade">
          <!-- the failure paths of this execution -->
          <rect x="260" :y="y + 246" width="1500" height="76" rx="8" fill="#FDECEA" :stroke="RED" stroke-width="2.5" />
          <image href="/icons/sns.svg" x="276" :y="y + 262" width="44" height="44" />
          <text x="336" :y="y + 276" style="font-size: 24px" font-weight="700" fill="#16191F">interrupted: a worker call was killed; release the lock, no email</text>
          <text x="336" :y="y + 308" style="font-size: 24px" fill="#1E3A5F">✕ failed: drain if needed, release the lock, email via SNS OpsAlerts (RAG sync: export failed)</text>
        </g>
      </template>

      <!-- IngestSource: the data column -->
      <template v-else>
        <text x="50" y="108" style="font-size: 25px" fill="#1E3A5F">Run name: &lt;source&gt;-&lt;export id&gt;, for example gitlab-&lt;export id&gt;.</text>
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
