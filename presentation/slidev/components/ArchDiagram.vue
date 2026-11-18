<script setup lang="ts">
// The one architecture diagram of the talk. Slides 6-11 and 14 all render this component, so the boxes
// never move; only the highlight changes. Every node and every arrow is an SVG group with an id
// (n-* and e-*). A scene is a list of steps; each step names the arrow and the node it lights and
// the numbered callout shown next to that arrow. The slide passes its click count as `step`.
//
// Icons and names come from docs/diagrams/aws-architecture-2026-11-18.svg (official AWS
// Architecture Icons, package 07312026), extracted into public/icons/.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ scene: string, step?: number }>(), { step: 0 })

type Box = { id: string, x: number, y: number, title: string, sub: string, icon: string, ext?: boolean }
const W = 280
const H = 170
const R1 = 95
const R2 = 330
const R3 = 545
const boxes: Box[] = [
  { id: 'backstage', x: 0, y: R1, title: 'Backstage', sub: 'sign-in proxy', icon: 'backstage', ext: true },
  { id: 'apigw', x: 330, y: R1, title: 'API Gateway', sub: 'POST /query', icon: 'apigw' },
  { id: 'lambda', x: 660, y: R1, title: 'Query Lambda', sub: 'checks + audit', icon: 'lambda' },
  { id: 'bedrock', x: 990, y: R1, title: 'Bedrock', sub: 'KB · Haiku 4.5', icon: 'kb' },
  { id: 'vectors', x: 1320, y: R1, title: 'S3 Vectors', sub: 'vector index', icon: 's3vectors' },
  { id: 'dynamo', x: 330, y: R2, title: 'DynamoDB', sub: 'cap · pause', icon: 'dynamodb' },
  { id: 'sync', x: 0, y: R3, title: 'Sync workflow', sub: '03:00 + 15:00', icon: 'stepfunctions' },
  { id: 'export', x: 660, y: R3, title: 'Exporters', sub: 'Python Lambdas', icon: 'lambda' },
  { id: 'corpus', x: 990, y: R3, title: 'S3 corpus', sub: 'docs + sidecars', icon: 's3' },
]

// Arrows. `lane` (the path) sets the style: query = solid (request time), sync = dashed (scheduled).
type Edge = { id: string, d: string, lane: 'query' | 'sync', n: [number, number] }
const edges: Edge[] = [
  { id: 'q1', lane: 'query', d: `M280,${R1 + 85} L330,${R1 + 85}`, n: [305, R1 + 85] },
  { id: 'q2', lane: 'query', d: `M610,${R1 + 85} L660,${R1 + 85}`, n: [635, R1 + 85] },
  { id: 'q3', lane: 'query', d: `M720,${R1 + H} L560,${R2}`, n: [585, R1 + H + 55] },
  { id: 'q4', lane: 'query', d: `M940,${R1 + 50} L990,${R1 + 50}`, n: [965, R1 + 50] },
  { id: 'vec', lane: 'query', d: `M1270,${R1 + 85} L1320,${R1 + 85}`, n: [1295, R1 + 85] },
  { id: 'q6', lane: 'query', d: `M940,${R1 + 120} L990,${R1 + 120}`, n: [965, R1 + 120] },
  { id: 'q7', lane: 'query', d: `M840,${R1 + H} L840,${R1 + H + 22} L140,${R1 + H + 22} L140,${R1 + H}`, n: [490, R1 + H + 22] },
  { id: 's1', lane: 'sync', d: `M280,${R3 + 85} L660,${R3 + 85}`, n: [470, R3 + 85] },
  { id: 's2', lane: 'sync', d: `M800,${R2 + 100} L800,${R3}`, n: [800, R2 + 150] },
  { id: 's3', lane: 'sync', d: `M940,${R3 + 85} L990,${R3 + 85}`, n: [965, R3 + 85] },
  { id: 's4', lane: 'sync', d: `M680,${R3} L600,${R2 + H}`, n: [640, R3 - 22] },
  { id: 's5', lane: 'sync', d: `M1130,${R3} L1130,${R1 + H}`, n: [1130, R2 + 75] },
]

// Arrowhead: a triangle at the end of the last segment, so it takes the edge's colour by class.
function head(d: string) {
  const pts = [...d.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map(m => [Number(m[1]), Number(m[2])])
  const [x1, y1] = pts[pts.length - 2]
  const [x2, y2] = pts[pts.length - 1]
  const a = Math.atan2(y2 - y1, x2 - x1)
  const L = 22
  const w = 11
  const bx = x2 - L * Math.cos(a)
  const by = y2 - L * Math.sin(a)
  const p = (x: number, y: number) => `${x.toFixed(1)},${y.toFixed(1)}`
  return [p(x2, y2), p(bx + w * Math.sin(a), by - w * Math.cos(a)), p(bx - w * Math.sin(a), by + w * Math.cos(a))].join(' ')
}

// Badges sit on a node corner: the 2 guardrails on Bedrock, the audit log and alarms on the
// Lambda, the budget on DynamoDB.
const badges = [
  { id: 'gin', x: 1230, y: R1 - 22, icon: 'guardrails', amber: true },
  { id: 'gground', x: 1230, y: R1 + H - 8, icon: 'guardrails', amber: true },
  { id: 'audit', x: 900, y: R1 - 22, icon: 'logs' },
  { id: 'alarms', x: 900, y: R1 + H - 8, icon: 'alarms' },
  { id: 'budget', x: 310, y: R2 + H - 40, icon: 'budgets' },
]

// Steps per scene: `edge` and `nodes` light up, `badges` light up, `say` is the callout
// (max 8 words), `at` is where the callout sits. `n` numbers the callout and the arrow alike.
// Spotlight (owner rule 2026-11-18): only the step's focus is in colour; everything else is
// greyed out. Step 0 of each scene focuses its whole region; the clicks narrow inside it.
// Regions in talk order: 1 entry, 2 pause and cap checks, 3 retrieval and generation, 4 answer check and
// audit, 5 sync path, 6 alarms and spending limits, 7 everything lit (`all`).
type Step = { n?: number, edge?: string[], nodes?: string[], badges?: string[], say?: string, at?: [number, number], lane?: 'query' | 'sync', all?: boolean }
const TOP: [number, number] = [0, 8]
const BOTTOM: [number, number] = [0, 752]
const scenes: Record<string, Step[]> = {
  overview: [
    { say: 'The two paths share DynamoDB and the Knowledge Base', at: TOP },
    { lane: 'query', edge: ['q1', 'q2', 'q3', 'q4', 'vec', 'q6', 'q7'], nodes: ['backstage', 'apigw', 'lambda', 'dynamo', 'bedrock', 'vectors'], badges: ['gin', 'gground'], say: 'Question path: solid arrows, seconds', at: TOP },
    { lane: 'sync', edge: ['s1', 's2', 's3', 's4', 's5', 'vec'], nodes: ['sync', 'sources', 'export', 'corpus', 'dynamo', 'bedrock', 'vectors'], say: 'Sync path: dashed arrows, twice a day', at: BOTTOM },
  ],
  ask1: [
    { nodes: ['backstage', 'apigw'], say: 'The request goes from Backstage to API Gateway', at: TOP },
    { n: 1, lane: 'query', edge: ['q1'], nodes: ['apigw'], say: 'POST /query with an idempotency key', at: TOP },
    { n: 2, lane: 'query', edge: ['q2'], nodes: ['lambda'], say: 'One Lambda handles every question', at: TOP },
    { n: 3, lane: 'query', edge: ['q3'], nodes: ['dynamo'], say: 'Pause check, then daily cap, before any paid call', at: TOP },
  ],
  ask2: [
    { lane: 'query', edge: ['q4', 'vec'], nodes: ['bedrock', 'vectors'], badges: ['gin'], say: 'Retrieval and generation: Bedrock, S3 Vectors', at: TOP },
    { n: 4, lane: 'query', edge: ['q4'], nodes: ['bedrock'], badges: ['gin'], say: 'RetrieveAndGenerate; input guardrail screens the question', at: TOP },
    { n: 5, lane: 'query', edge: ['vec'], nodes: ['vectors'], say: 'Top 12 chunks; deprecated pages filtered out', at: TOP },
  ],
  ask3: [
    { lane: 'query', edge: ['q6', 'q7'], nodes: ['lambda', 'backstage'], badges: ['gground', 'audit'], say: 'Grounding check, audit record and reply', at: TOP },
    { n: 6, lane: 'query', edge: ['q6'], nodes: ['bedrock'], badges: ['gground'], say: 'Grounding check: below 0.7 means refuse', at: TOP },
    { n: 7, lane: 'query', nodes: ['lambda'], badges: ['audit'], say: 'Audit record written, or no answer', at: TOP },
    { n: 8, lane: 'query', edge: ['q7'], nodes: ['backstage'], say: 'Answer, citations, index age, traceId', at: TOP },
  ],
  fresh1: [
    { lane: 'sync', edge: ['s1', 's2', 's3'], nodes: ['sync', 'sources', 'export', 'corpus'], say: 'The sync path: 03:00 and 15:00 UTC', at: BOTTOM },
    { n: 1, lane: 'sync', edge: ['s1'], nodes: ['export'], say: 'Lease the source, then run its exporter', at: BOTTOM },
    { n: 2, lane: 'sync', edge: ['s2'], nodes: ['sources', 'export'], say: 'Fetch only changed GitLab and Confluence pages', at: BOTTOM },
    { n: 3, lane: 'sync', edge: ['s3'], nodes: ['corpus'], say: 'Write only changed files; mark deleted pages', at: BOTTOM },
  ],
  fresh2: [
    { lane: 'sync', edge: ['s5', 'vec', 's4'], nodes: ['corpus', 'bedrock', 'vectors', 'dynamo'], say: 'From corpus to index, then commit', at: BOTTOM },
    { n: 4, lane: 'sync', edge: ['s5'], nodes: ['bedrock'], say: 'KB ingestion job: chunk, embed (Titan V2)', at: BOTTOM },
    { n: 5, lane: 'sync', edge: ['vec'], nodes: ['vectors'], say: 'Vectors land in the S3 Vectors index', at: BOTTOM },
    { n: 6, lane: 'sync', edge: ['s4'], nodes: ['dynamo'], say: 'Complete run only: commit watermark, release lease', at: BOTTOM },
  ],
  operate: [
    { nodes: ['lambda', 'dynamo'], badges: ['alarms', 'budget'], say: 'Alarms, the daily cap and the monthly budget', at: TOP },
    { n: 1, lane: 'query', nodes: ['lambda'], badges: ['alarms'], say: '27 alarms notify OpsAlerts by email', at: TOP },
    { n: 2, lane: 'query', edge: ['q3'], nodes: ['dynamo'], say: '10 questions a day, then HTTP 429', at: TOP },
    { n: 3, lane: 'query', nodes: ['dynamo'], badges: ['budget'], say: '50 USD a month trips the kill switch', at: TOP },
    { all: true, say: 'All together: the whole system', at: TOP },
  ],
}

const steps = computed(() => scenes[props.scene] ?? [])
const current = computed(() => steps.value[Math.min(props.step, steps.value.length - 1)] ?? {})
const active = computed(() => {
  const s = new Set<string>()
  current.value.edge?.forEach(e => s.add(`e-${e}`))
  current.value.nodes?.forEach(n => s.add(`n-${n}`))
  current.value.badges?.forEach(b => s.add(`b-${b}`))
  return s
})
// The overview opens with nothing dimmed, and the summary step lights everything again.
const neutral = computed(() => (props.scene === 'overview' && props.step === 0) || !!current.value.all)

function state(id: string) {
  if (neutral.value) return 'idle'
  if (active.value.has(id)) return 'on'
  return 'dim'
}
// Numbers on arrows: shown for the active step and the travelled ones.
const numbered = computed(() => {
  const m = new Map<string, number>()
  steps.value.slice(0, Math.min(props.step, steps.value.length - 1) + 1).forEach((st) => {
    if (st.n !== undefined) st.edge?.forEach(e => m.set(e, st.n!))
  })
  return m
})
const laneOf = computed(() => current.value.lane ?? 'query')
const callout = computed(() => {
  const st = current.value
  if (!st.say) return null
  const label = st.n !== undefined ? `${st.n}` : ''
  const width = st.say.length * 17 + (label ? 110 : 50)
  const e = edges.find(x => x.id === st.edge?.[0])
  const b = boxes.find(x => x.id === st.nodes?.[0])
  const g = badges.find(x => x.id === st.badges?.[0])
  const anchor = e ? e.n[0] : g ? g.x + 30 : b ? b.x + W / 2 : 800
  const x = Math.max(0, Math.min(1600 - width, anchor - width / 2))
  return { text: st.say, label, x, y: (st.at ?? TOP)[1], width }
})
const showLegend = computed(() => props.scene === 'overview' && props.step === 0)
</script>

<template>
  <svg class="arch" :class="`lane-${laneOf}`" viewBox="-6 0 1612 812" role="img" :aria-label="`Architecture diagram, ${scene}, step ${step}`">
    <!-- AWS Region frame -->
    <rect x="315" y="70" width="1285" height="670" rx="18" class="region" />
    <text x="1580" y="722" text-anchor="end" class="region-label">AWS eu-west-1</text>

    <!-- arrows -->
    <g v-for="e in edges" :id="`e-${e.id}`" :key="`${scene}-${e.id}`" class="edge" :class="[e.lane, state(`e-${e.id}`), state(`e-${e.id}`) === 'on' ? `lane-${laneOf}` : '']">
      <path :d="e.d" :pathLength="laneOf === 'query' && e.lane === 'query' ? 1 : undefined" class="line" />
      <polygon :points="head(e.d)" class="tip" />
      <g v-if="numbered.has(e.id)" class="num">
        <circle :cx="e.n[0]" :cy="e.n[1]" r="23" />
        <text :x="e.n[0]" :y="e.n[1] + 10" text-anchor="middle">{{ numbered.get(e.id) }}</text>
      </g>
    </g>

    <!-- external source, outside AWS -->
    <g id="n-sources" class="sources" :class="state('n-sources')">
      <text x="800" y="375" text-anchor="middle" class="src">GitLab · Confluence</text>
      <text x="800" y="413" text-anchor="middle" class="src-sub">outside AWS</text>
    </g>

    <!-- nodes -->
    <g v-for="b in boxes" :id="`n-${b.id}`" :key="`${scene}-${b.id}`" class="node" :class="state(`n-${b.id}`)">
      <rect :x="b.x" :y="b.y" :width="W" :height="H" rx="16" class="box" :class="{ ext: b.ext }" />
      <rect v-if="b.ext" :x="b.x + W / 2 - 34" :y="b.y + 10" width="68" height="68" rx="12" class="chip" />
      <image :href="`/icons/${b.icon}.svg`" :x="b.x + W / 2 - 30" :y="b.y + 14" width="60" height="60" />
      <text :x="b.x + W / 2" :y="b.y + 112" text-anchor="middle" class="title">{{ b.title }}</text>
      <text :x="b.x + W / 2" :y="b.y + 152" text-anchor="middle" class="sub">{{ b.sub }}</text>
    </g>

    <!-- badges -->
    <g v-for="b in badges" :id="`b-${b.id}`" :key="`${scene}-${b.id}`" class="badge" :class="[state(`b-${b.id}`), { amber: b.amber }]">
      <circle :cx="b.x + 30" :cy="b.y + 30" r="32" class="ring" />
      <image :href="`/icons/${b.icon}.svg`" :x="b.x + 8" :y="b.y + 8" width="44" height="44" />
    </g>

    <!-- callout: 1 per step, next to the active arrow, numbered like the arrow -->
    <g v-if="callout" :key="`c-${scene}-${step}`" class="callout" :class="`lane-${laneOf}`">
      <rect :x="callout.x" :y="callout.y" :width="callout.width" height="56" rx="28" />
      <g v-if="callout.label">
        <circle :cx="callout.x + 30" :cy="callout.y + 28" r="21" class="cnum" />
        <text :x="callout.x + 30" :y="callout.y + 38" text-anchor="middle" class="cnum-t">{{ callout.label }}</text>
      </g>
      <text :x="callout.x + (callout.label ? 64 : 26)" :y="callout.y + 39" class="ctext">{{ callout.text }}</text>
    </g>

    <!-- legend: shown once, on the overview slide -->
    <g v-if="showLegend" class="legend">
      <line x1="330" y1="780" x2="400" y2="780" class="lg-solid" />
      <text x="412" y="791">question path</text>
      <line x1="640" y1="780" x2="710" y2="780" class="lg-dash" />
      <text x="722" y="791">sync path</text>
      <circle cx="985" cy="780" r="18" class="lg-amber" />
      <text x="1014" y="791">guardrail</text>
      <rect x="1180" y="762" width="56" height="36" rx="8" class="lg-region" />
      <text x="1248" y="791">AWS Region</text>
    </g>
  </svg>
</template>

<style>
/* Dark mode: Slidev puts the class `dark` on <html>. Not scoped, so the selector reaches <html>. */
html.dark svg.arch {
  --c-text: #e6edf3;
  --c-sub: #b6c1cc;
  --c-box: #18212c;
  --c-stroke: #5b6773;
  --c-edge: #8b98a5;
  --c-query: #7aa7ff;
  --c-sync: #4fd1a5;
  --c-amber: #f5b14c;
  --c-region: #38bdf8;
  --c-callout: #1c2a3d;
}
</style>

<style scoped>
.arch {
  /* 440 of the 551 px canvas height: the SVG scales by 0.54, so 32 px text projects at 25 pt.
     Pinned to the same place on every slide, so the diagram never moves between slides (with the
     fade transition in the slide frontmatter); only the spotlight changes. */
  display: block;
  position: absolute;
  top: 100px;
  left: 0;
  right: 0;
  height: 440px;
  width: auto;
  max-width: 100%;
  margin: 0 auto;
  font-family: var(--deck-sans);
  --c-text: #1b2430;
  --c-sub: #4a5563;
  --c-box: #ffffff;
  --c-stroke: #9aa5b1;
  --c-edge: #6b7785;
  --c-query: #1d4ed8;
  --c-sync: #047857;
  --c-amber: #b45309;
  --c-region: #0e7490;
  --c-callout: #eef3ff;
}
.region { fill: none; stroke: var(--c-region); stroke-width: 3; stroke-dasharray: 14 9; opacity: .7; }
.region-label { fill: var(--c-region); font-size: 30px; font-weight: 700; }

.box { fill: var(--c-box); stroke: var(--c-stroke); stroke-width: 2.5; }
.box.ext { stroke-dasharray: 8 6; }
.chip { fill: #f1f3f5; }
.title { fill: var(--c-text); font-size: 34px; font-weight: 700; }
.sub { fill: var(--c-sub); font-size: 32px; }
.src { fill: var(--c-text); font-size: 34px; font-weight: 700; }
.src-sub { fill: var(--c-sub); font-size: 32px; }

.line { fill: none; stroke: var(--c-edge); stroke-width: 4; }
.tip { fill: var(--c-edge); }
.edge.sync .line { stroke-dasharray: 14 10; }
.num circle { fill: var(--c-edge); }
.num text { fill: #fff; font-size: 30px; font-weight: 700; }

/* Spotlight states: idle (all lit), on (the focus of this click), dim (everything else, greyed). */
.node, .edge, .badge, .sources { transition: filter .4s ease, opacity .4s ease; }
.dim { filter: grayscale(.8) opacity(.35); }
.node.on .box { filter: drop-shadow(0 0 10px var(--c-query)); }
.on.edge.lane-sync .line { filter: drop-shadow(0 0 6px var(--c-sync)); }
.on.edge.lane-query .line { filter: drop-shadow(0 0 6px var(--c-query)); }
.on.edge .line { stroke-width: 7; }
.on.lane-query .line { stroke: var(--c-query); }
.on.lane-query .tip, .on.lane-query .num circle { fill: var(--c-query); }
.on.lane-sync .line { stroke: var(--c-sync); }
.on.lane-sync .tip, .on.lane-sync .num circle { fill: var(--c-sync); }
.node.on .box { stroke: var(--c-query); stroke-width: 5; }

/* Flow along the active arrow: a solid arrow draws itself on, a dashed arrow moves its dashes.
   Each runs once, in under 0.5 s, so the final frame is a still (the PDF shows that frame). */
.lane-query .on.edge.query .line { stroke-dasharray: 1; animation: draw .45s ease-out 1; }
.on.edge.sync .line { animation: flow .45s linear 1; }
@keyframes draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
@keyframes flow { from { stroke-dashoffset: 48; } to { stroke-dashoffset: 0; } }

.badge .ring { fill: var(--c-box); stroke: var(--c-stroke); stroke-width: 3; }
.badge.amber .ring { stroke: var(--c-amber); stroke-width: 5; }
.badge.on .ring { stroke-width: 7; filter: drop-shadow(0 0 10px var(--c-query)); }
.badge.on:not(.amber) .ring { stroke: var(--c-query); }

.callout rect { fill: var(--c-callout); stroke: var(--c-query); stroke-width: 3; }
.callout.lane-sync rect { stroke: var(--c-sync); }
.callout .cnum { fill: var(--c-query); }
.callout.lane-sync .cnum { fill: var(--c-sync); }
.callout .cnum-t { fill: #fff; font-size: 28px; font-weight: 700; }
.callout .ctext { fill: var(--c-text); font-size: 32px; font-weight: 600; }
.callout { animation: pop .3s ease-out 1; }
@keyframes pop { from { opacity: 0; } to { opacity: 1; } }

.legend text { fill: var(--c-text); font-size: 30px; }
.lg-solid { stroke: var(--c-edge); stroke-width: 5; }
.lg-dash { stroke: var(--c-edge); stroke-width: 5; stroke-dasharray: 14 10; }
.lg-amber { fill: none; stroke: var(--c-amber); stroke-width: 5; }
.lg-region { fill: none; stroke: var(--c-region); stroke-width: 3; stroke-dasharray: 10 6; }

@media (prefers-reduced-motion: reduce) {
  .on.edge .line, .callout { animation: none !important; }
  .node, .edge, .badge, .sources { transition: none; }
}
</style>
