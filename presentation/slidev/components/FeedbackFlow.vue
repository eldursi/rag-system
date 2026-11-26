<script setup lang="ts">
// The feedback email (D-167, ticket 71; built, not deployed), drawn like ArchDiagram: white
// background, flat official icons with the name under each icon, thin lines, open arrowheads, black
// numbered circles, an AWS Cloud group and a dashed Region group. The email inbox sits outside it.
// Focus rule (owner, 2026-11-18): the part being discussed gets a thin blue outline; every other
// node and arrow drops to 40% opacity. Step 0 shows the whole diagram, with nothing dimmed.
// Sizes: viewBox 1600 wide shown at 900 px (x 0.5625), so 30-unit text projects at 24.8 pt at 1920 px.
// Secondary text is navy, not grey. The failure path is red and dashed, with its own label.
// Facts: docs/decision-log.md D-167, docs/RUNBOOK.md "Feedback emails".
import { computed } from 'vue'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })

type Node = { id: string, x: number, y: number, name: string, sub: string, sub2?: string, icon?: string, w: number, ext?: boolean, small?: boolean }
const nodes: Node[] = [
  { id: 'backstage', x: 110, y: 200, name: 'Backstage', sub: 'thumbs-down', icon: 'backstage', w: 200, ext: true },
  { id: 'apigw', x: 400, y: 200, name: 'API Gateway', sub: 'POST /feedback', icon: 'apigw', w: 230 },
  { id: 'lambda', x: 660, y: 200, name: 'Query Lambda', sub: 'writes 1 item', icon: 'lambda', w: 230 },
  { id: 'table', x: 960, y: 200, name: 'FeedbackTable', sub: 'stream on', icon: 'dynamodb', w: 250 },
  { id: 'notify', x: 960, y: 450, name: 'FeedbackNotifyFn', sub: 'thumbs-down only', sub2: 'waits up to 5 min', icon: 'lambda', w: 290 },
  { id: 'cost', x: 610, y: 450, name: 'CostTable', sub: 'notify-cap#<date>', sub2: '25 emails a day', icon: 'dynamodb', w: 270 },
  { id: 'sns', x: 1220, y: 200, name: 'OpsAlerts', sub: 'SNS topic', icon: 'sns', w: 180 },
  { id: 'queue', x: 1215, y: 470, name: 'Failure queue', sub: '+ errors alarm', w: 220, small: true },
]

// Arrows. `fail` arrows are red and dashed. `n` and `at` place the numbered circle.
type Edge = { id: string, d: string, n?: string, at?: [number, number], fail?: boolean }
const edges: Edge[] = [
  { id: 'e1a', d: 'M150,200 L354,200', n: '1', at: [300, 200] },
  { id: 'e1b', d: 'M446,200 L614,200' },
  { id: 'e1c', d: 'M706,200 L912,200' },
  { id: 'e2', d: 'M960,318 L960,404', n: '2', at: [920, 360] },
  { id: 'e3', d: 'M912,450 L666,450', n: '3', at: [775, 450] },
  { id: 'e4', d: 'M1006,430 L1116,430 L1116,200 L1174,200', n: '4', at: [1116, 316] },
  { id: 'e4b', d: 'M1266,200 L1352,200' },
  { id: 'eF', d: 'M1006,470 L1172,470', fail: true },
]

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

type Step = { nodes?: string[], edges?: string[], n?: string, say: string, all?: boolean }
const steps: Step[] = [
  { all: true, say: 'Steps 1 to 4: a thumbs-down becomes 1 email in the alarm inbox' },
  { nodes: ['backstage', 'apigw', 'lambda', 'table'], edges: ['e1a', 'e1b', 'e1c'], n: '1', say: 'A thumbs-down on POST /feedback writes 1 item to FeedbackTable' },
  { nodes: ['table', 'notify'], edges: ['e2'], n: '2', say: 'The table stream starts FeedbackNotifyFn; a repeat on the same answer sends nothing' },
  { nodes: ['notify', 'cost'], edges: ['e3'], n: '3', say: 'A counter in CostTable allows 25 emails a UTC day, then 1 closing line' },
  { nodes: ['notify', 'sns', 'card'], edges: ['e4', 'e4b'], n: '4', say: '1 digest email to OpsAlerts: traceId, category, comment; never the IP or the question' },
]
const current = computed(() => steps[Math.min(props.step, steps.length - 1)])
const focusNodes = computed(() => new Set(current.value.all ? [] : current.value.nodes ?? []))
const focusEdges = computed(() => new Set(current.value.all ? [] : current.value.edges ?? []))
const nodeClass = (id: string) => (!current.value.all && !focusNodes.value.has(id) ? 'dim' : '')
const edgeClass = (id: string) => (!current.value.all && !focusEdges.value.has(id) ? 'dim' : '')
const label = 'The feedback email, built and not yet deployed. 1: a thumbs-down in Backstage goes through API Gateway, POST /feedback, to the Query Lambda, which writes 1 item to FeedbackTable. 2: the table stream starts FeedbackNotifyFn for thumbs-down items only, in batches of up to 5 minutes; a repeat sends nothing. 3: a counter in CostTable allows 25 emails a UTC day. 4: 1 digest email goes to the SNS topic OpsAlerts, the alarm inbox, with traceId, category and comment, never the IP or the question. A failed batch goes to a failure queue, and an errors alarm fires.'
</script>

<template>
  <div class="fb-wrap">
    <svg class="fb" viewBox="0 0 1600 640" role="img" :aria-label="label" font-family="Inter, Helvetica, Arial, sans-serif">
      <rect x="0" y="0" width="1600" height="640" fill="#ffffff" />

      <!-- groups: AWS Cloud (solid) and the Region (dashed); the inbox stays outside -->
      <rect x="230" y="26" width="1120" height="600" fill="none" stroke="#232F3E" stroke-width="2" />
      <rect x="230" y="26" width="34" height="34" fill="#232F3E" />
      <text x="276" y="54" style="font-size: 30px" font-weight="600" fill="#232F3E">AWS Cloud</text>
      <rect x="254" y="72" width="1072" height="540" fill="none" stroke="#00A4A6" stroke-width="2" stroke-dasharray="10 7" />
      <text x="272" y="104" style="font-size: 30px" font-weight="600" fill="#00838F">Region eu-west-1</text>

      <!-- legend: blue solid = the thumbs-down path, red dashed = a failed batch -->
      <line x1="500" x2="550" y1="44" y2="44" stroke="#0972D3" stroke-width="4" />
      <text x="560" y="54" style="font-size: 30px" fill="#16191F">thumbs-down path 1 to 4</text>
      <line x1="960" x2="1010" y1="44" y2="44" stroke="#D13212" stroke-width="4" stroke-dasharray="10 6" />
      <text x="1020" y="54" style="font-size: 30px" fill="#16191F">on failure</text>

      <!-- arrows -->
      <g v-for="e in edges" :key="e.id" class="edge" :class="edgeClass(e.id)">
        <path :d="e.d" fill="none" :stroke="e.fail ? '#D13212' : '#0972D3'" stroke-width="3" stroke-linejoin="round" :stroke-dasharray="e.fail ? '10 6' : undefined" />
        <polyline :points="head(e.d)" fill="none" :stroke="e.fail ? '#D13212' : '#0972D3'" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      </g>

      <!-- nodes: icon, then the name and 1 or 2 short lines under it -->
      <g v-for="n in nodes.filter(x => !x.small)" :key="n.id" class="node" :class="nodeClass(n.id)">
        <image :href="`/icons/${n.icon}.svg`" :x="n.x - 36" :y="n.y - 36" width="72" height="72" />
        <text :x="n.x" :y="n.y + 72" text-anchor="middle" style="font-size: 31px" font-weight="600" fill="#16191F">{{ n.name }}</text>
        <text :x="n.x" :y="n.y + 106" text-anchor="middle" style="font-size: 30px" fill="#1E3A5F">{{ n.sub }}</text>
        <text v-if="n.sub2" :x="n.x" :y="n.y + 140" text-anchor="middle" style="font-size: 30px" fill="#1E3A5F">{{ n.sub2 }}</text>
      </g>

      <!-- failure queue: a small queue glyph (no icon in the set), red label -->
      <g class="node" :class="nodeClass('queue')">
        <rect x="1187" y="444" width="56" height="52" rx="6" fill="#ffffff" stroke="#D13212" stroke-width="3" />
        <line v-for="k in 3" :key="k" :x1="1199 + (k - 1) * 16" :x2="1199 + (k - 1) * 16" y1="456" y2="484" stroke="#D13212" stroke-width="5" stroke-linecap="round" />
        <text x="1215" y="532" text-anchor="middle" style="font-size: 30px" font-weight="600" fill="#16191F">Failure queue</text>
        <text x="1215" y="566" text-anchor="middle" style="font-size: 30px" fill="#B0270E">+ errors alarm</text>
      </g>

      <!-- the email, outside AWS: what it carries and what it never carries -->
      <g class="node" :class="nodeClass('card')">
        <rect x="1358" y="104" width="236" height="290" rx="8" fill="#ffffff" stroke="#1E3A5F" stroke-width="2.5" />
        <polyline points="1358,112 1476,162 1594,112" fill="none" stroke="#1E3A5F" stroke-width="2.5" stroke-linejoin="round" />
        <text x="1476" y="200" text-anchor="middle" style="font-size: 31px" font-weight="700" fill="#16191F">1 email</text>
        <text x="1374" y="238" style="font-size: 30px" fill="#1E3A5F">traceId</text>
        <text x="1374" y="272" style="font-size: 30px" fill="#1E3A5F">category</text>
        <text x="1374" y="306" style="font-size: 30px" fill="#1E3A5F">comment</text>
        <text x="1374" y="340" style="font-size: 30px" font-weight="600" fill="#B0270E">✗ no IP</text>
        <text x="1374" y="374" style="font-size: 30px" font-weight="600" fill="#B0270E">✗ no question</text>
      </g>

      <!-- focus outline: 1 thin blue rectangle per focused node -->
      <template v-for="n in nodes" :key="`f-${n.id}`">
        <rect v-if="focusNodes.has(n.id) && !n.small" :x="n.x - n.w / 2" :y="n.y - 42" :width="n.w" :height="n.sub2 ? 194 : 160" rx="8" fill="none" stroke="#0972D3" stroke-width="2.5" />
      </template>
      <rect v-if="focusNodes.has('card')" x="1352" y="96" width="246" height="306" rx="10" fill="none" stroke="#0972D3" stroke-width="2.5" />

      <!-- numbered circles: black with a bold white label -->
      <g v-for="e in edges.filter(x => x.at)" :key="`n-${e.id}`" class="edge" :class="edgeClass(e.id)">
        <circle :cx="e.at?.[0]" :cy="e.at?.[1]" r="22" fill="#232F3E" />
        <text :x="e.at?.[0]" :y="(e.at?.[1] ?? 0) + 10" text-anchor="middle" style="font-size: 30px" font-weight="700" fill="#ffffff">{{ e.n }}</text>
      </g>
    </svg>

    <p class="fb-cap">
      <b v-if="current.n" class="cap-n">{{ current.n }}</b>{{ current.say }}
    </p>
  </div>
</template>

<style scoped>
.fb-wrap { position: absolute; top: 76px; left: 0; right: 0; }
.fb { display: block; width: 900px; height: auto; margin: 0 auto; border: 1px solid #d5dbdb; }
.node, .edge { transition: opacity .3s ease; }
.dim { opacity: .4; }
.fb-cap { text-align: center; font-size: 20px; margin: 0.45rem 0 0; min-height: 1.5em; }
.cap-n {
  display: inline-flex; align-items: center; justify-content: center;
  width: 1.6rem; height: 1.6rem; margin-right: 0.55rem; border-radius: 999px;
  background: #232F3E; color: #fff; font-size: 17px;
}
html.dark .fb { border-color: #34404d; }
@media (prefers-reduced-motion: reduce) {
  .node, .edge { transition: none; }
}
</style>
