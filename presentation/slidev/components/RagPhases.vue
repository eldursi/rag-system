<script setup lang="ts">
// RAG in 2 rows: index ahead of time (green, dashed), then answer each question (blue, solid).
// Card style: soft rounded nodes, a tinted icon chip, a numbered step badge, and a legend.
const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })

type Glyph = 'doc' | 'chunks' | 'vector' | 'store' | 'user' | 'search' | 'model' | 'answer'
type Box = { name: string, sub: string, glyph: Glyph, tint: string, ink: string }
const GREEN = '#1D8102'
const BLUE = '#0972D3'
const AMBER = { tint: '#FDF1E3', ink: '#B45309' }
const BLUE_T = { tint: '#E8F1FC', ink: BLUE }
const GREEN_T = { tint: '#E6F4E4', ink: GREEN }
const PURPLE_T = { tint: '#F1E9FB', ink: '#7B3FE4' }

const BH = 176
const rows: { y: number, w: number, gap: number, colour: string, dash?: string, label: string, note: string, boxes: Box[] }[] = [
  {
    y: 80, w: 372, gap: 76, colour: GREEN, dash: '12 9', label: 'INDEX', note: 'ahead of time, after each sync',
    boxes: [
      { name: 'Our docs', sub: 'GitLab, Confluence', glyph: 'doc', ...AMBER },
      { name: 'Chunks', sub: 'cut by meaning', glyph: 'chunks', ...AMBER },
      { name: 'Embedding model', sub: 'meaning as numbers', glyph: 'vector', ...BLUE_T },
      { name: 'Vector store', sub: 'S3 Vectors', glyph: 'store', ...GREEN_T },
    ],
  },
  {
    y: 368, w: 292, gap: 64, colour: BLUE, label: 'ANSWER', note: 'each question, in seconds',
    boxes: [
      { name: 'Question', sub: 'from an employee', glyph: 'user', ...BLUE_T },
      { name: 'Question vector', sub: '1024 numbers', glyph: 'vector', ...BLUE_T },
      { name: 'Closest chunks', sub: 'the 12 nearest', glyph: 'search', ...GREEN_T },
      { name: 'Language model', sub: 'reads the chunks', glyph: 'model', ...PURPLE_T },
      { name: 'Answer', sub: 'with links', glyph: 'answer', ...GREEN_T },
    ],
  },
]
const X0 = 42
const bx = (r: number, i: number) => X0 + i * (rows[r].w + rows[r].gap)
const cx = (r: number, i: number) => bx(r, i) + rows[r].w / 2
// Step badges run 1-4 on the index row and 5-9 on the answer row.
const num = (r: number, i: number) => (r === 0 ? i + 1 : rows[0].boxes.length + i + 1)

const op = (r: number) => (props.step === 0 || props.step >= 3 || props.step === r + 1 ? 1 : 0.35)
const border = (r: number, i: number) => {
  if (props.step === r + 1) return rows[r].colour
  if (r === 0 && i === 3) return GREEN // the shared store stays marked
  return '#C9D8EA'
}

function head(xt: number, yt: number, dx: number, dy: number) {
  const L = 16
  const w = 10
  const bx = xt - L * dx
  const by = yt - L * dy
  return `${bx + w * dy},${by - w * dx} ${xt},${yt} ${bx - w * dy},${by + w * dx}`
}

// The answer row reads the same store that the index row fills.
const sx = cx(0, 3)
const qx = cx(1, 2)
const ly = rows[0].y + BH + 36
</script>

<template>
  <svg class="rp" viewBox="0 0 1800 630" role="img" aria-label="Row 1, index, ahead of time: GitLab and Confluence pages are cut into chunks, an embedding model turns each chunk into numbers, and the vectors go into 1 vector store, S3 Vectors. Row 2, answer, for each question: the question becomes a vector of 1024 numbers, finds the 12 closest chunks in the same store, the language model reads the question and the chunks, and the answer comes back with links to the pages." font-family="Inter, Helvetica, Arial, sans-serif">
    <defs>
      <filter id="rp-shadow" x="-10%" y="-10%" width="120%" height="130%">
        <feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#1E3A5F" flood-opacity="0.12" />
      </filter>
    </defs>
    <rect x="1" y="1" width="1798" height="628" rx="28" fill="#ffffff" stroke="#DCE6F2" stroke-width="2" />

    <!-- store to search: a query-time read, so solid blue -->
    <g :opacity="Math.min(op(0), op(1))" class="fade">
      <path :d="`M${sx},${rows[0].y + BH + 4} L${sx},${ly} L${qx},${ly} L${qx},${rows[1].y - 8}`" fill="none" :stroke="BLUE" stroke-width="3" stroke-linejoin="round" />
      <polyline :points="head(qx, rows[1].y - 8, 0, 1)" fill="none" :stroke="BLUE" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <rect :x="(sx + qx) / 2 - 190" :y="ly - 26" width="380" height="52" rx="26" fill="#ffffff" stroke="#C9D8EA" stroke-width="2" />
      <text :x="(sx + qx) / 2" :y="ly + 11" text-anchor="middle" style="font-size: 32px" font-weight="600" :fill="BLUE">search the same store</text>
    </g>

    <g v-for="(row, r) in rows" :key="r" :opacity="op(r)" class="fade">
      <!-- row label: a tinted pill, then a plain note -->
      <rect :x="X0" :y="row.y - 66" :width="r === 0 ? 132 : 178" height="48" rx="24" :fill="r === 0 ? GREEN_T.tint : BLUE_T.tint" />
      <text :x="X0 + 22" :y="row.y - 31" style="font-size: 30px; letter-spacing: 3px" font-weight="800" :fill="row.colour">{{ row.label }}</text>
      <text :x="X0 + (r === 0 ? 150 : 196)" :y="row.y - 31" style="font-size: 32px" fill="#1E3A5F">{{ row.note }}</text>

      <!-- arrows between the boxes: dashed on the index row, solid on the answer row -->
      <g v-for="i in row.boxes.length - 1" :key="`a${i}`">
        <line :x1="bx(r, i - 1) + row.w + 8" :x2="bx(r, i) - 10" :y1="row.y + BH / 2" :y2="row.y + BH / 2" :stroke="row.colour" stroke-width="3" :stroke-dasharray="row.dash" />
        <polyline :points="head(bx(r, i) - 10, row.y + BH / 2, 1, 0)" fill="none" :stroke="row.colour" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      </g>

      <g v-for="(b, i) in row.boxes" :key="i">
        <rect :x="bx(r, i)" :y="row.y" :width="row.w" :height="BH" rx="20" fill="#ffffff" :stroke="border(r, i)" stroke-width="3" filter="url(#rp-shadow)" />

        <!-- icon chip -->
        <g :transform="`translate(${cx(r, i) - 38}, ${row.y + 14})`">
          <rect width="76" height="76" rx="18" :fill="b.tint" />
          <image v-if="b.glyph === 'store'" href="/icons/s3vectors.svg" x="14" y="14" width="48" height="48" />
          <image v-else-if="b.glyph === 'model'" href="/icons/model.svg" x="14" y="14" width="48" height="48" />
          <g v-else-if="b.glyph === 'doc' || b.glyph === 'answer'" fill="none" :stroke="b.ink" stroke-width="3.5" stroke-linejoin="round">
            <path d="M24 14 h20 l10 10 v38 h-30 z" />
            <line x1="31" y1="36" x2="47" y2="36" /><line x1="31" y1="45" x2="47" y2="45" /><line x1="31" y1="54" x2="42" y2="54" />
            <g v-if="b.glyph === 'answer'"><circle cx="56" cy="58" r="12" :fill="b.ink" stroke="none" /><text x="56" y="65" text-anchor="middle" style="font-size: 18px" font-weight="700" fill="#ffffff" stroke="none">1</text></g>
          </g>
          <g v-else-if="b.glyph === 'chunks'" fill="none" :stroke="b.ink" stroke-width="3.5">
            <!-- semantic chunks (D-128): cut between sentences, so their sizes differ -->
            <rect x="16" y="18" width="18" height="26" rx="3" /><rect x="40" y="18" width="20" height="16" rx="3" />
            <rect x="16" y="50" width="18" height="10" rx="3" /><rect x="40" y="40" width="20" height="20" rx="3" />
          </g>
          <text v-else-if="b.glyph === 'vector'" x="38" y="49" text-anchor="middle" style="font-size: 26px" font-weight="700" font-family="Menlo, monospace" :fill="b.ink">[··]</text>
          <g v-else-if="b.glyph === 'user'" fill="none" :stroke="b.ink" stroke-width="3.5" stroke-linejoin="round">
            <circle cx="38" cy="30" r="10" /><path d="M20 60 Q38 34 56 60 Z" />
          </g>
          <g v-else-if="b.glyph === 'search'" fill="none" :stroke="b.ink" stroke-linecap="round">
            <circle cx="34" cy="34" r="14" stroke-width="4" /><line x1="44" y1="44" x2="57" y2="57" stroke-width="5" />
          </g>
        </g>

        <text :x="cx(r, i)" :y="row.y + 124" text-anchor="middle" style="font-size: 34px" font-weight="700" fill="#16191F">{{ b.name }}</text>
        <text :x="cx(r, i)" :y="row.y + 160" text-anchor="middle" style="font-size: 31px" fill="#1E3A5F">{{ b.sub }}</text>

        <!-- step badge on the top-left corner -->
        <circle :cx="bx(r, i) + 6" :cy="row.y + 6" r="22" fill="#16191F" />
        <text :x="bx(r, i) + 6" :y="row.y + 16" text-anchor="middle" style="font-size: 26px" font-weight="700" fill="#ffffff">{{ num(r, i) }}</text>
      </g>
    </g>

    <!-- legend -->
    <g transform="translate(900, 606)" style="font-size: 30px" fill="#1E3A5F">
      <line x1="-560" y1="-10" x2="-500" y2="-10" :stroke="GREEN" stroke-width="3" stroke-dasharray="12 9" />
      <text x="-486" y="0">index, ahead of time</text>
      <line x1="-140" y1="-10" x2="-80" y2="-10" :stroke="BLUE" stroke-width="3" />
      <text x="-66" y="0">answer, each question</text>
      <circle cx="320" cy="-10" r="18" fill="#16191F" />
      <text x="320" y="-1" text-anchor="middle" style="font-size: 22px" font-weight="700" fill="#ffffff">1</text>
      <text x="350" y="0">step order</text>
    </g>
  </svg>
</template>

<style scoped>
.rp { display: block; width: 840px; height: auto; margin: 0 auto; max-width: 100%; }
.fade { transition: opacity .3s ease; }
@media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
</style>
