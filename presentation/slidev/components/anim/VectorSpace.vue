<script setup lang="ts">
// Walkthrough: vector space and similarity search, on REAL data (vector-space-data.json):
// Titan V2 embeddings of 16 short chunks and the payment question, projected to 2D with PCA.
// Ranking uses cosine similarity in all 1,024 dimensions, never the 2D picture.
// Steps: 0 axes · 1 chunks by topic · 2 the question lands · 3 every chunk gets a cosine score (the angle) ·
// 4 the top scores are retrieved (a count, not a threshold) · 5 the 2D picture hides detail (Klarna).
import { computed } from 'vue'
import AnimStage from './AnimStage.vue'
import AToken from './AToken.vue'
import data from './vector-space-data.json'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })
const s = computed(() => props.step)

// Plot area x 60..560, y 30..385.
const X = (v: number) => 60 + (v + 0.4) * 476
const Y = (v: number) => 30 + (0.45 - v) * 350
type Topic = 'payments' | 'refunds' | 'on-call' | 'deployments'
const pts = data.chunks.map(c => ({ ...c, topic: c.topic as Topic, x: X(c.pca[0]), y: Y(c.pca[1]) }))
const Q = { x: X(data.question.pca[0]), y: Y(data.question.pca[1]) }
const ranked = [...pts].sort((a, b) => b.cos - a.cos)
const TOP = 5
const rank = (id: string) => ranked.findIndex(p => p.id === id)
const shown = ranked.slice(0, TOP + 1) // top 5 plus the first one below the cut
const klarna = pts.find(p => p.id === 'p4')!
// The small angle picture under the score list.
const G = { x: 612, y: 404 }
const kept = Math.round((data.explainedVariance[0] + data.explainedVariance[1]) * 100)

const rowY = (i: number) => 92 + i * 44 + (i >= TOP ? 22 : 0)
const legend: { t: Topic, label: string }[] = [
  { t: 'payments', label: 'payments' }, { t: 'refunds', label: 'refunds' },
  { t: 'on-call', label: 'on-call' }, { t: 'deployments', label: 'deployments' },
]
const fill = (t: Topic) => ({ payments: 'var(--green)', refunds: 'var(--blue)', 'on-call': 'var(--slate)', deployments: 'var(--amber)' })[t]
// Shape per topic, so colour is never the only signal.
const shape = (t: Topic, x: number, y: number, r = 7) => ({
  payments: `M${x - r},${y} a${r},${r} 0 1,0 ${2 * r},0 a${r},${r} 0 1,0 ${-2 * r},0`,
  refunds: `M${x - r},${y - r} h${2 * r} v${2 * r} h${-2 * r} z`,
  'on-call': `M${x},${y - r - 1} L${x + r + 1},${y + r} L${x - r - 1},${y + r} z`,
  deployments: `M${x},${y - r - 1} L${x + r + 1},${y} L${x},${y + r + 1} L${x - r - 1},${y} z`,
})[t]

const captions = [
  `Real Titan V2 vectors for 16 chunks, flattened from 1,024 numbers to 2`,
  'Chunks on the same topic land together; on-call and deployments overlap',
  'The question is embedded by the same model and lands among the payment chunks',
  'Search scores each chunk by its angle to the question: cosine similarity',
  'Keep the top 5 here, up to 12 in Ask the Docs: a count, not a score threshold',
  `Klarna looks far away in 2D yet ranks 5th: the flat picture keeps ${kept}% of the variation`,
]
</script>

<template>
  <AnimStage :step="s" :w="900" :h="420" :caption="captions">
    <!-- axes -->
    <path d="M60,395 L60,20 M60,395 L575,395" stroke="var(--line)" stroke-width="2" fill="none" />

    <!-- legend -->
    <g class="anim-fade" :opacity="s >= 1 ? 1 : 0">
      <g v-for="(l, i) in legend" :key="l.t">
        <path :d="shape(l.t, 300 + i * 0, 44 + i * 26, 6)" :fill="fill(l.t)" stroke="none" />
        <text x="314" :y="49 + i * 26" style="font-size: 15px">{{ l.label }}</text>
      </g>
    </g>

    <!-- chunk points -->
    <g v-for="(p, i) in pts" :key="p.id" class="anim-fade"
      :opacity="s >= 1 ? (s >= 4 && rank(p.id) >= TOP ? 0.3 : 1) : 0"
      :style="{ transitionDelay: s === 1 ? `${i * 40}ms` : '0ms' }">
      <path :d="shape(p.topic, p.x, p.y)" :fill="fill(p.topic)" stroke="var(--page)" stroke-width="1.5" />
    </g>

    <!-- the question -->
    <AToken :d="`M${Q.x},-20 L${Q.x},${Q.y}`" :at="2" label="?" kind="q" :ms="900" :size="18" />
    <text class="anim-fade" :opacity="s >= 2 && s < 3 ? 1 : 0" :x="Q.x - 24" :y="Q.y + 5" text-anchor="end" font-weight="700"
      style="font-size: 15px; fill: var(--blue)">"What payment types do we offer?"</text>

    <!-- scores: leader lines from each point to its row -->
    <g class="anim-fade" :opacity="s >= 3 ? 1 : 0">
      <text x="610" y="60" font-weight="750" style="font-size: 17px">Cosine score (1,024 numbers)</text>
      <g v-for="(p, i) in shown" :key="p.id" class="anim-fade" :opacity="s >= 4 && i >= TOP ? 0.45 : 1">
        <path :d="`M${p.x + 9},${p.y} C${p.x + 60},${p.y} 560,${rowY(i) - 5} 604,${rowY(i) - 5}`" fill="none"
          :stroke="fill(p.topic)" stroke-width="1.5" stroke-dasharray="4 4" />
        <text x="610" :y="rowY(i)" font-weight="700" style="font-size: 16px; fill: var(--blue)">{{ p.cos.toFixed(2) }}</text>
        <text x="656" :y="rowY(i)" style="font-size: 15px">{{ p.short }}</text>
      </g>
      <text x="610" :y="rowY(TOP) + 22" style="font-size: 14px; fill: var(--muted)">… 10 more, lower</text>
    </g>

    <!-- what the score measures: the angle between 2 vectors (direction, not length) -->
    <g class="anim-fade" :opacity="s >= 3 ? 1 : 0">
      <path :d="`M${G.x},${G.y} L${G.x + 62},${G.y}`" fill="none" stroke="var(--blue)" stroke-width="2.5" marker-end="url(#anim-arrow)" />
      <path :d="`M${G.x},${G.y} L${G.x + 44},${G.y - 38}`" fill="none" stroke="var(--green)" stroke-width="2.5" marker-end="url(#anim-arrow)" />
      <path :d="`M${G.x + 26},${G.y} A26,26 0 0 0 ${G.x + 19.7},${G.y - 17}`" fill="none" stroke="var(--text)" stroke-width="1.5" />
      <text :x="G.x + 90" :y="G.y - 22" style="font-size: 15px" font-weight="700">score = cos(angle)</text>
      <text :x="G.x + 90" :y="G.y" style="font-size: 15px; fill: var(--muted)">direction counts, not length</text>
    </g>

    <!-- retrieval cut -->
    <g class="anim-fade" :opacity="s >= 4 ? 1 : 0">
      <text x="896" :y="rowY(TOP - 1) + 40" text-anchor="end" font-weight="700" style="font-size: 14px; fill: var(--blue)">retrieved: inside the box</text>
      <rect x="600" y="70" width="298" :height="rowY(TOP - 1) - 50" rx="10" fill="none" stroke="var(--blue)" stroke-width="2" />
    </g>

    <!-- projection caveat -->
    <g class="anim-fade" :opacity="s >= 5 ? 1 : 0">
      <circle :cx="klarna.x" :cy="klarna.y" r="17" fill="none" stroke="var(--amber)" stroke-width="2.5" stroke-dasharray="5 4" />
      <text :x="klarna.x" :y="klarna.y + 38" text-anchor="middle" font-weight="700" style="font-size: 15px; fill: var(--amber)">far in 2D, still 5th</text>
    </g>
  </AnimStage>
</template>
