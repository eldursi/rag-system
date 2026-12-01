<script setup lang="ts">
// The logical architecture (section 02): 3 responsibilities, every row read left to right.
//   1 Ingestion (scheduled)  - export approved pages, stage them with metadata
//   2 Indexing (scheduled)   - chunk, embed, store into the index
//   3 Answering (per question) - question, retrieve from the index, augment, generate, validate
// The index sits between the rows: indexing writes it, answering reads it. No AWS names here.
// `step` = the slide's click count: 0 context, 1 ingestion, 2 indexing, 3 answering.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 99 })

const W = 128
const H = 64
const R1 = 58 // top of the preparation row
const R3 = 262 // top of the answering row
type Box = { id: string, x: number, y: number, name: string, sub: string, g: 1 | 2 | 3 }
const boxes: Box[] = [
  { id: 'export', x: 250, y: R1, name: 'Export', sub: 'approved pages', g: 1 },
  { id: 'stage', x: 410, y: R1, name: 'Stage', sub: 'with metadata', g: 1 },
  { id: 'chunk', x: 570, y: R1, name: 'Chunk', sub: 'into passages', g: 2 },
  { id: 'embed', x: 730, y: R1, name: 'Embed', sub: 'as vectors', g: 2 },
  { id: 'store', x: 890, y: R1, name: 'Store', sub: 'in the index', g: 2 },
  { id: 'question', x: 250, y: R3, name: 'Question', sub: 'within limits', g: 3 },
  { id: 'retrieve', x: 410, y: R3, name: 'Retrieve', sub: 'top passages', g: 3 },
  { id: 'augment', x: 570, y: R3, name: 'Augment', sub: 'the prompt', g: 3 },
  { id: 'generate', x: 730, y: R3, name: 'Generate', sub: 'a draft', g: 3 },
  { id: 'validate', x: 890, y: R3, name: 'Validate', sub: 'before return', g: 3 },
]
const show = (g: number) => props.step >= g
const cls = (g: number) => (show(g) ? '' : 'gone')

function right(x1: number, x2: number, y: number) {
  return { d: `M${x1},${y} L${x2},${y}`, head: `${x2 - 9},${y - 6.5} ${x2},${y} ${x2 - 9},${y + 6.5}` }
}
const arrows = computed(() => {
  const a: { g: number, d: string, head: string }[] = []
  const row = (ids: string[], g: number[]) => ids.slice(0, -1).forEach((id, i) => {
    const b1 = boxes.find(b => b.id === id)!
    const b2 = boxes.find(b => b.id === ids[i + 1])!
    a.push({ g: g[i], ...right(b1.x + W / 2 + 2, b2.x - W / 2 - 3, b1.y + H / 2) })
  })
  a.push({ g: 1, ...right(132, 250 - W / 2 - 3, R1 + H / 2) })
  row(['export', 'stage', 'chunk', 'embed', 'store'], [1, 2, 2, 2])
  a.push({ g: 3, ...right(132, 250 - W / 2 - 3, R3 + H / 2) })
  row(['question', 'retrieve', 'augment', 'generate', 'validate'], [3, 3, 3, 3])
  return a
})
const label = 'Logical architecture. Outside the system: GitLab and Confluence on the left of the top row, engineers in Backstage on the left of the bottom row. Inside, top row, left to right: 1 ingestion, scheduled: export approved pages, stage them with metadata; 2 indexing, scheduled: chunk into passages, embed as vectors, store in the index. Bottom row, left to right: 3 answering, for each question: the question within limits, retrieve the top passages from the index, augment the prompt, generate a draft, validate it, then return the answer with sources, or a refusal, to the engineer.'
</script>

<template>
  <svg class="arch" viewBox="0 0 1000 384" role="img" :aria-label="label" font-family="Inter, Helvetica, Arial, sans-serif">
    <rect x="146" y="6" width="850" height="372" rx="14" class="sysbox" />
    <text x="982" y="368" text-anchor="end" class="sys-t">Ask the Docs</text>

    <!-- externals -->
    <rect x="6" :y="R1 - 6" width="124" :height="H + 12" rx="10" class="ext" />
    <text x="68" :y="R1 + 26" text-anchor="middle" class="nm">GitLab</text>
    <text x="68" :y="R1 + 50" text-anchor="middle" class="nm">Confluence</text>
    <rect x="6" :y="R3 - 6" width="124" :height="H + 12" rx="10" class="ext" />
    <text x="68" :y="R3 + 26" text-anchor="middle" class="nm">Engineers</text>
    <text x="68" :y="R3 + 50" text-anchor="middle" class="sb">in Backstage</text>

    <!-- stage labels -->
    <text x="186" y="40" class="rowlab gi" :class="cls(1)">1 · INGESTION · scheduled</text>
    <text x="506" y="40" class="rowlab gi" :class="cls(2)">2 · INDEXING · scheduled</text>
    <line x1="490" y1="26" x2="490" :y2="R1 + H + 10" class="divider" :class="cls(2)" />
    <text x="982" :y="R3 - 14" text-anchor="end" class="rowlab ga" :class="cls(3)">3 · ANSWERING · for each question</text>

    <!-- arrows along the rows -->
    <g v-for="(a, i) in arrows" :key="i" :class="[cls(a.g), a.g === 3 ? 'aa' : 'ia']">
      <path :d="a.d" fill="none" />
      <polyline :points="a.head" class="hd" />
    </g>

    <!-- boxes -->
    <g v-for="b in boxes" :key="b.id" :class="[cls(b.g), b.g === 3 ? 'row-a' : 'row-i']">
      <rect :x="b.x - W / 2" :y="b.y" :width="W" :height="H" rx="10" class="bx" />
      <text :x="b.x" :y="b.y + 28" text-anchor="middle" class="nm">{{ b.name }}</text>
      <text :x="b.x" :y="b.y + 51" text-anchor="middle" class="sb">{{ b.sub }}</text>
    </g>

    <!-- the index, written by Store and read by Retrieve -->
    <g :class="cls(2)">
      <rect x="350" y="166" width="600" height="46" rx="23" class="cyl" />
      <text x="650" y="196" text-anchor="middle" class="nm">Index: passages, vectors, metadata</text>
      <g class="ia">
        <path :d="`M890,${R1 + H + 2} L890,162`" fill="none" />
        <polyline points="883.5,153 890,162 896.5,153" class="hd" />
      </g>
    </g>
    <g :class="cls(3)" class="aa">
      <path :d="`M410,214 L410,${R3 - 4}`" fill="none" />
      <polyline :points="`403.5,${R3 - 13} 410,${R3 - 4} 416.5,${R3 - 13}`" class="hd" />
      <text x="420" y="242" class="lab">reads</text>
      <path :d="`M890,${R3 + H + 2} L890,350 L68,350 L68,${R3 + H + 12}`" fill="none" />
      <polyline :points="`61.5,${R3 + H + 21} 68,${R3 + H + 12} 74.5,${R3 + H + 21}`" class="hd" />
      <text x="480" y="344" text-anchor="middle" class="lab">answer with sources, or a refusal</text>
    </g>
  </svg>
</template>

<style scoped>
.arch { display: block; width: 100%; height: auto; }
.gone { opacity: 0; }
g, text, line { transition: opacity 0.3s ease; }
@media (prefers-reduced-motion: reduce) { g, text, line { transition: none; } }
.sysbox { fill: none; stroke: var(--slate); stroke-width: 2; stroke-dasharray: 8 6; }
.sys-t { font-size: 17px; font-weight: 800; fill: var(--muted); }
.ext { fill: var(--card); stroke: var(--text); stroke-width: 2; }
.bx { fill: var(--card); stroke-width: 2.5; }
.row-i .bx { stroke: var(--green); stroke-dasharray: 7 4; }
.row-a .bx { stroke: var(--blue); }
.nm { font-size: 21px; font-weight: 700; fill: var(--text); }
.sb { font-size: 16px; font-weight: 600; fill: var(--muted); }
.ia path { stroke: var(--green); stroke-width: 2.5; stroke-dasharray: 7 5; }
.aa path { stroke: var(--blue); stroke-width: 2.5; }
.ia .hd { fill: none; stroke: var(--green); stroke-width: 2.5; stroke-linejoin: round; }
.aa .hd { fill: none; stroke: var(--blue); stroke-width: 2.5; stroke-linejoin: round; }
.lab { font-size: 16px; font-weight: 600; fill: var(--blue); }
.cyl { fill: var(--card); stroke: var(--slate); stroke-width: 2.5; }
.divider { stroke: var(--green); stroke-width: 1.5; stroke-dasharray: 3 4; }
.rowlab { font-size: 15px; font-weight: 800; letter-spacing: 0.06em; }
.gi { fill: var(--green); }
.ga { fill: var(--blue); }
</style>
