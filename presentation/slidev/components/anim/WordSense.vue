<script setup lang="ts">
// Walkthrough: context decides meaning, on REAL data (word-sense-data.json): Titan V2 embeddings of
// fruit words, technology words, "apple", "Apple" and 4 sentences, projected to 2D with PCA.
// Scores in the panel are cosine similarity in all 1,024 dimensions.
// Steps: 0 axes · 1 fruit words · 2 technology words · 3 "apple" on its own · 4 "Apple" ·
// 5 sentences settle the meaning · 6 sentences sit apart from single words.
import { computed } from 'vue'
import AnimStage from './AnimStage.vue'
import data from './word-sense-data.json'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })
const s = computed(() => props.step)

// Plot area x 60..560, y 30..390.
const X = (v: number) => 70 + (v + 0.58) * 455
const Y = (v: number) => 34 + (0.42 - v) * 360
type Kind = 'fruit' | 'tech' | 'word' | 'fruit-sentence' | 'tech-sentence'
const at: Record<Kind, number> = { fruit: 1, tech: 2, word: 3, 'fruit-sentence': 5, 'tech-sentence': 5 }
const items = data.items.map(i => ({ ...i, kind: i.kind as Kind, x: X(i.pca[0]), y: Y(i.pca[1]) }))
const firstStep = (i: typeof items[number]) => i.id === 'Apple' ? 4 : at[i.kind]

// Hand-placed labels so nothing overlaps: [dx, dy, anchor].
const place: Record<string, [number, number, 'start' | 'end' | 'middle']> = {
  banana: [-12, 4, 'end'], orange: [12, -4, 'start'], pear: [-12, 6, 'end'], strawberry: [12, 5, 'start'],
  fruit: [12, 5, 'start'], iphone: [0, 28, 'middle'], samsung: [12, 5, 'start'], microsoft: [0, -14, 'middle'],
  laptop: [-12, 5, 'end'], techco: [-12, -6, 'end'], apple: [0, 26, 'middle'], Apple: [12, 5, 'start'],
  s_fruit: [-10, -14, 'middle'], s_pie: [12, 5, 'start'], s_tech: [0, -14, 'start'], s_stock: [12, 12, 'start'],
}
const short: Record<string, string> = {
  s_fruit: '"…ate a crisp apple…"', s_pie: '"…baked an apple pie…"',
  s_tech: '"Apple announced a new iPhone…"', s_stock: '"Apple shares rose…"',
}
const colour = (k: Kind) => k.startsWith('fruit') ? 'var(--green)' : k.startsWith('tech') ? 'var(--blue)' : 'var(--amber)'
const isSentence = (k: Kind) => k.endsWith('sentence')

// Panel rows: closer to "fruit" or to "iPhone"?
const rows = [
  { id: 'apple', label: 'apple', at: 3 },
  { id: 'Apple', label: 'Apple', at: 4 },
  { id: 's_pie', label: '"…baked an apple pie…"', at: 5 },
  { id: 's_tech', label: '"Apple announced a new iPhone…"', at: 5 },
] as const
const cos = data.cosine as Record<string, { fruit: number, iphone: number }>
const bar = (v: number) => Math.max(2, v * 230)
const rowY = (i: number) => 96 + i * 74

const captions = [
  'Real Titan V2 vectors, flattened from 1,024 numbers to 2',
  'Fruit words land together',
  'Technology words land together, far from the fruit',
  '"apple" on its own is ambiguous: almost as close to iPhone as to fruit',
  'Capital "Apple" leans to technology',
  'In a sentence, context settles the meaning',
  'Sentences also sit apart from single words: compare chunks with chunks',
]
</script>

<template>
  <AnimStage :step="s" :w="900" :h="420" :caption="captions">
    <!-- axes -->
    <path d="M60,402 L60,22 M60,402 L548,402" stroke="var(--line)" stroke-width="2" fill="none" />

    <!-- step 6: the sentence region -->
    <g class="anim-fade" :opacity="s >= 6 ? 1 : 0">
      <path d="M66,250 C60,200 140,215 175,250 C230,300 330,330 345,370 C355,398 200,398 150,385 C90,370 70,300 66,250 z"
        fill="none" stroke="var(--amber)" stroke-width="2.5" stroke-dasharray="7 5" />
      <text x="200" y="300" text-anchor="middle" font-weight="700" style="font-size: 15px; fill: var(--amber)">sentences</text>
    </g>

    <!-- points and labels -->
    <g v-for="(p, i) in items" :key="p.id" class="anim-fade"
      :opacity="s >= firstStep(p) ? 1 : 0"
      :style="{ transitionDelay: s === firstStep(p) ? `${(i % 5) * 50}ms` : '0ms' }">
      <circle v-if="p.kind === 'fruit' || p.kind === 'fruit-sentence'" :cx="p.x" :cy="p.y" r="7"
        :fill="isSentence(p.kind) ? 'var(--card)' : colour(p.kind)" :stroke="colour(p.kind)" stroke-width="2.5" />
      <rect v-else-if="p.kind === 'tech' || p.kind === 'tech-sentence'" :x="p.x - 7" :y="p.y - 7" width="14" height="14"
        :fill="isSentence(p.kind) ? 'var(--card)' : colour(p.kind)" :stroke="colour(p.kind)" stroke-width="2.5" />
      <path v-else :d="`M${p.x},${p.y - 10} L${p.x + 10},${p.y} L${p.x},${p.y + 10} L${p.x - 10},${p.y} z`"
        fill="var(--amber)" stroke="var(--page)" stroke-width="1.5" />
      <text :x="p.x + place[p.id][0]" :y="p.y + place[p.id][1]" :text-anchor="place[p.id][2]"
        :font-weight="p.kind === 'word' ? 750 : 500"
        :style="{ fontSize: (p.kind === 'word' ? 17 : 15) + 'px', fill: p.kind === 'word' ? 'var(--amber)' : 'var(--text)' }">{{ short[p.id] ?? p.text }}</text>
    </g>

    <!-- panel: closer to fruit or to iPhone? -->
    <g class="anim-fade" :opacity="s >= 3 ? 1 : 0">
      <text x="600" y="50" font-weight="750" style="font-size: 17px">Cosine score against…</text>
      <circle cx="606" cy="68" r="6" fill="var(--green)" />
      <text x="618" y="73" style="font-size: 15px">"fruit"</text>
      <rect x="684" y="62" width="12" height="12" fill="var(--blue)" />
      <text x="702" y="73" style="font-size: 15px">"iPhone"</text>
      <text x="780" y="73" class="anim-fade" :opacity="s >= 5 ? 1 : 0" style="font-size: 15px; fill: var(--muted)">hollow = sentence</text>
    </g>
    <g v-for="(r, i) in rows" :key="r.id" class="anim-fade" :opacity="s >= r.at ? 1 : 0">
      <text x="600" :y="rowY(i)" font-weight="700" :style="{ fontSize: '15px', fill: r.id.startsWith('s_') ? 'var(--text)' : 'var(--amber)' }">{{ r.label }}</text>
      <rect x="600" :y="rowY(i) + 10" :width="s >= r.at ? bar(cos[r.id].fruit) : 0" height="16" fill="var(--green)" class="anim-bar" />
      <text :x="608 + bar(cos[r.id].fruit)" :y="rowY(i) + 23" style="font-size: 14px; font-variant-numeric: tabular-nums">{{ cos[r.id].fruit.toFixed(2) }}</text>
      <rect x="600" :y="rowY(i) + 30" :width="s >= r.at ? bar(cos[r.id].iphone) : 0" height="16" fill="var(--blue)" class="anim-bar" />
      <text :x="608 + bar(cos[r.id].iphone)" :y="rowY(i) + 43" style="font-size: 14px; font-variant-numeric: tabular-nums">{{ cos[r.id].iphone.toFixed(2) }}</text>
    </g>
  </AnimStage>
</template>

<style>
.anim-bar { transition: width 500ms var(--ease-out); }
@media (prefers-reduced-motion: reduce) { .anim-bar { transition: none; } }
</style>
