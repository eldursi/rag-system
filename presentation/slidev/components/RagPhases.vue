<script setup lang="ts">
// Slide 4: how RAG works, drawn as 2 rows. Row 1 (index, ahead of time) uses the green of the
// sync path; row 2 (ask, per question) uses the blue of the question path. The architecture
// diagram (ArchDiagram) uses the same colours. Its letters and numbers count other steps, so the
// arrows here carry no labels (Claude review 2026-11-19, finding 2).
// Why 2 rows: LangChain and the Bedrock User Guide draw indexing and answering as 2 separate
// pictures (docs/research/rag-intro-explainers-2026-11-19.md, section 3, point 3).
// Steps: 0 = whole, 1 = the index row in focus, 2 = the ask row in focus, 3 = whole again
// (so the PDF, which shows the last step, shows both rows).
// Sizes: viewBox 1800 wide shown at 900 px (x 0.5); 33-unit text projects at 24.3 pt at 1920 px.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })

type Box = { name: string, sub: string, nums?: string, glyph: 'doc' | 'chunks' | 'numbers' | 'icon' | 'search' | 'answer' | 'user', icon?: string, ext?: boolean }
const W = 372
const GAP = 92
const X0 = 20
const x = (i: number) => X0 + i * (W + GAP)
// Row 2 has 5 boxes (the question becomes a vector first), so its boxes are narrower.
const bw = (r: number) => (r === 0 ? W : 300)
const bx = (r: number, i: number) => (r === 0 ? x(i) : X0 + i * (300 + 65))
const rows: { y: number, colour: string, title: string, boxes: Box[] }[] = [
  {
    y: 84, colour: '#1D8102', title: 'Index the docs, ahead of time and after each sync',
    boxes: [
      { name: 'Our docs', sub: 'GitLab, Confluence', glyph: 'doc', ext: true },
      { name: 'Chunks', sub: 'cut by meaning', glyph: 'chunks' },
      { name: 'Embedding model', sub: 'meaning as numbers', glyph: 'numbers', nums: '[0.12, -0.40 …]' },
      { name: 'Vector store', sub: 'S3 Vectors', glyph: 'icon', icon: 's3vectors' },
    ],
  },
  {
    y: 474, colour: '#0972D3', title: 'Answer a question, in seconds',
    boxes: [
      { name: 'Question', sub: 'from an employee', glyph: 'user', ext: true },
      { name: 'Question vector', sub: '1024 numbers', glyph: 'numbers', nums: '[0.3, …]' },
      { name: 'Closest chunks', sub: 'the 12 nearest', glyph: 'search' },
      { name: 'Language model', sub: 'reads the chunks', glyph: 'icon', icon: 'model' },
      { name: 'Answer', sub: 'with links', glyph: 'answer' },
    ],
  },
]
const BH = 190
const op = (r: number) => (props.step === 0 || props.step >= 3 || props.step === r + 1 ? 1 : 0.4)
const stroke = (r: number, b: Box) => (props.step === r + 1 ? rows[r].colour : '#1E3A5F')

function head(xt: number, yt: number, dx: number, dy: number) {
  const L = 16
  const w = 10
  const bx = xt - L * dx
  const by = yt - L * dy
  return `${bx + w * dy},${by - w * dx} ${xt},${yt} ${bx - w * dy},${by + w * dx}`
}
</script>

<template>
  <svg class="rp" viewBox="0 0 1800 700" role="img" aria-label="Row 1, index: GitLab and Confluence pages are cut into chunks, an embedding model turns each chunk into numbers, and the vectors go into 1 vector store for both tools. Row 2, ask: a question becomes a vector of 1024 numbers, finds the 12 closest chunks in the same store, the language model reads the question and the chunks, and the answer comes back with links to the pages." font-family="Inter, Helvetica, Arial, sans-serif">
    <rect x="0" y="0" width="1800" height="700" fill="#ffffff" />

    <!-- the ask row reads the same vector store that the index row fills -->
    <g :opacity="Math.min(op(0), op(1)) === 1 ? 1 : 0.4" class="fade">
      <path :d="`M${x(3) + W / 2},${84 + BH + 6} L${x(3) + W / 2},${84 + BH + 70} L${bx(1, 2) + 150},${84 + BH + 70} L${bx(1, 2) + 150},${474 - 6}`" fill="none" stroke="#1E3A5F" stroke-width="3" stroke-dasharray="10 8" stroke-linejoin="round" />
      <polyline :points="head(bx(1, 2) + 150, 474 - 6, 0, 1)" fill="none" stroke="#1E3A5F" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <text :x="(bx(1, 2) + 150 + x(3) + W / 2) / 2" :y="84 + BH + 60" text-anchor="middle" style="font-size: 33px" fill="#1E3A5F">search the same store</text>
    </g>

    <g v-for="(row, r) in rows" :key="r" :opacity="op(r)" class="fade">
      <text :x="X0" :y="row.y - 20" style="font-size: 34px" font-weight="700" :fill="row.colour">{{ row.title }}</text>

      <g v-for="(b, i) in row.boxes" :key="i">
        <rect :x="bx(r, i)" :y="row.y" :width="bw(r)" :height="BH" rx="8" fill="#ffffff" :stroke="stroke(r, b)" stroke-width="2.5" :stroke-dasharray="b.ext ? '9 6' : undefined" />
        <!-- glyphs: icon area is 64 high, centred, above the name -->
        <image v-if="b.glyph === 'icon'" :href="`/icons/${b.icon}.svg`" :x="bx(r, i) + bw(r) / 2 - 32" :y="row.y + 16" width="64" height="64" />
        <g v-else-if="b.glyph === 'doc' || b.glyph === 'answer'">
          <rect :x="bx(r, i) + bw(r) / 2 - 26" :y="row.y + 14" width="52" height="66" rx="4" fill="#ffffff" stroke="#1E3A5F" stroke-width="3" />
          <line v-for="j in 3" :key="j" :x1="bx(r, i) + bw(r) / 2 - 16" :x2="bx(r, i) + bw(r) / 2 + 16" :y1="row.y + 24 + j * 12" :y2="row.y + 24 + j * 12" stroke="#1E3A5F" stroke-width="3" />
          <g v-if="b.glyph === 'answer'">
            <circle :cx="bx(r, i) + bw(r) / 2 + 28" :cy="row.y + 70" r="16" fill="#1D8102" />
            <text :x="bx(r, i) + bw(r) / 2 + 28" :y="row.y + 79" text-anchor="middle" style="font-size: 24px" font-weight="700" fill="#ffffff">1</text>
          </g>
        </g>
        <g v-else-if="b.glyph === 'chunks'">
          <!-- semantic chunks (D-128): cut between sentences, so their sizes differ -->
          <rect v-for="j in 3" :key="j" :x="bx(r, i) + bw(r) / 2 - 50 + (j - 1) * 36" :y="row.y + 22" width="28" :height="[50, 34, 42][j - 1]" rx="3" fill="#ffffff" stroke="#1E3A5F" stroke-width="3" />
        </g>
        <g v-else-if="b.glyph === 'numbers'">
          <text :x="bx(r, i) + bw(r) / 2" :y="row.y + 60" text-anchor="middle" style="font-size: 33px" font-family="Menlo, monospace" fill="#1E3A5F">{{ b.nums }}</text>
        </g>
        <g v-else-if="b.glyph === 'user'">
          <circle :cx="bx(r, i) + bw(r) / 2" :cy="row.y + 34" r="14" fill="none" stroke="#1E3A5F" stroke-width="3" />
          <path :d="`M${bx(r, i) + bw(r) / 2 - 26},${row.y + 78} Q${bx(r, i) + bw(r) / 2},${row.y + 40} ${bx(r, i) + bw(r) / 2 + 26},${row.y + 78} Z`" fill="none" stroke="#1E3A5F" stroke-width="3" stroke-linejoin="round" />
        </g>
        <g v-else-if="b.glyph === 'search'">
          <circle :cx="bx(r, i) + bw(r) / 2 - 6" :cy="row.y + 42" r="20" fill="none" stroke="#1E3A5F" stroke-width="4" />
          <line :x1="bx(r, i) + bw(r) / 2 + 8" :y1="row.y + 56" :x2="bx(r, i) + bw(r) / 2 + 26" :y2="row.y + 74" stroke="#1E3A5F" stroke-width="5" stroke-linecap="round" />
        </g>
        <text :x="bx(r, i) + bw(r) / 2" :y="row.y + 128" text-anchor="middle" style="font-size: 34px" font-weight="700" fill="#16191F">{{ b.name }}</text>
        <text :x="bx(r, i) + bw(r) / 2" :y="row.y + 170" text-anchor="middle" style="font-size: 33px" fill="#1E3A5F">{{ b.sub }}</text>
      </g>

      <g v-for="i in row.boxes.length - 1" :key="`a${i}`">
        <line :x1="bx(r, i - 1) + bw(r) + 8" :x2="bx(r, i) - 8" :y1="row.y + BH / 2" :y2="row.y + BH / 2" :stroke="row.colour" stroke-width="3" />
        <polyline :points="head(bx(r, i) - 8, row.y + BH / 2, 1, 0)" fill="none" :stroke="row.colour" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      </g>
    </g>
  </svg>
</template>

<style scoped>
.rp { display: block; width: 900px; height: auto; margin: 0 auto; max-width: 100%; }
.fade { transition: opacity .3s ease; }
@media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
</style>
