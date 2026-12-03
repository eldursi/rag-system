<script setup lang="ts">
// Walkthrough: the optional Rerank step (src/implementations/bedrock/converse-generation.ts `rerank`).
// It reorders the retrieved passages only; it cannot add one retrieval missed. It runs only when
// `rerankerModelArn` is set (contracts/query-settings.ts), so it is off by default. Illustrative titles.
// Steps: 0 retrieved order · 1 reranked order · 2 a page never retrieved stays missing · 3 off by default.
// Motion (chart-animation): on step 1 each row glides from its retrieved place to its new rank.
import { computed } from 'vue'
import AnimStage from './AnimStage.vue'
import ANode from './ANode.vue'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })
const s = computed(() => props.step)

const L = 175
const R = 725
const RW = 290
const rowY = (i: number) => 104 + i * 48
const before = ['Gift cards at checkout', 'Card and PayPal', 'Refund to original card', 'Klarna instalments', 'Apple Pay, Google Pay']
// After: the index into `before` for each new place.
const after = [1, 4, 3, 0, 2]
const curve = (from: number, to: number) => {
  const y1 = rowY(from), y2 = rowY(to)
  return `M${L + RW / 2},${y1} C${450},${y1} ${450},${y2} ${R - RW / 2 - 8},${y2}`
}
// A reranked row starts on top of its retrieved row and glides to its new place.
const glide = (b: number, j: number) => s.value >= 1
  ? { transform: `translate(${R - L}px, ${rowY(j) - rowY(b)}px)`, transitionDelay: s.value === 1 ? `${j * 70}ms` : '0ms' }
  : { transform: 'translate(0px, 0px)', transitionDelay: '0ms' }

const captions = [
  'Retrieval hands over its list, in its own order',
  'A reranker reads question and passage together, and reorders the list',
  'It only reorders: a page retrieval missed stays missing',
  'Off by default: it runs only when rerankerModelArn is set',
]
</script>

<template>
  <AnimStage :step="s" :w="900" :h="420" :caption="captions">
    <text :x="L" y="64" text-anchor="middle" font-weight="750" style="font-size: 17px">Retrieved order</text>
    <text class="anim-label" :opacity="s >= 1 ? 1 : 0" :x="R" y="64" text-anchor="middle" font-weight="750" style="font-size: 17px">After rerank</text>
    <ANode :x="450" :y="44" :w="200" :h="56" label="Rerank" sub="Bedrock, eu-central-1" kind="q" :at="1" :hi="1"
      :dashed="s >= 3" :size="17" />

    <!-- before -->
    <g v-for="(t, i) in before" :key="'b' + i" class="anim-node" :style="{ transitionDelay: `${i * 50}ms` }">
      <rect :x="L - RW / 2" :y="rowY(i) - 19" :width="RW" height="38" rx="8" fill="var(--card)" stroke="var(--green)" stroke-width="2" />
      <text :x="L - RW / 2 + 14" :y="rowY(i) + 5" font-weight="700" style="font-size: 15px; fill: var(--muted)">{{ i + 1 }}</text>
      <text :x="L - RW / 2 + 36" :y="rowY(i) + 5" style="font-size: 15px">{{ t }}</text>
    </g>

    <!-- moves: each curve draws on with its row; dashed once the step is shown as off -->
    <g class="anim-fade" :opacity="s >= 1 ? 1 : 0">
      <path v-for="(b, j) in after" :key="'c' + j" :d="curve(b, j)" fill="none" stroke="var(--blue)" stroke-width="2"
        marker-end="url(#anim-arrow)" pathLength="1" :stroke-dasharray="s >= 3 ? '0.02 0.015' : 1"
        :stroke-dashoffset="s >= 1 ? 0 : 1" class="anim-draw" />
    </g>

    <!-- after: rows glide from their retrieved place to their new rank -->
    <g v-for="(b, j) in after" :key="'a' + j" class="rr-glide" :opacity="s >= 1 ? 1 : 0" :style="glide(b, j)">
      <rect :x="L - RW / 2" :y="rowY(b) - 19" :width="RW" height="38" rx="8" fill="var(--card)" stroke="var(--green)" stroke-width="2" />
      <text :x="L - RW / 2 + 14" :y="rowY(b) + 5" font-weight="700" style="font-size: 15px; fill: var(--muted)">{{ j + 1 }}</text>
      <text :x="L - RW / 2 + 36" :y="rowY(b) + 5" style="font-size: 15px">{{ before[b] }}</text>
    </g>

    <!-- never retrieved -->
    <g class="anim-node" :class="{ 'is-hidden': s < 2 }" :opacity="s >= 2 ? 1 : 0">
      <rect :x="R - RW / 2" :y="rowY(5) - 4" :width="RW" height="38" rx="8" fill="none" stroke="var(--amber)" stroke-width="2.5"
        stroke-dasharray="7 5" />
      <text :x="R - RW / 2 + 14" :y="rowY(5) + 20" font-weight="700" style="font-size: 15px; fill: var(--amber)">✗</text>
      <text :x="R - RW / 2 + 36" :y="rowY(5) + 20" style="font-size: 15px">Website payment types page</text>
    </g>
    <text class="anim-label" :opacity="s >= 2 ? 1 : 0" :x="R" :y="rowY(5) + 56" text-anchor="middle" font-weight="700"
      style="font-size: 15px; fill: var(--amber)">never retrieved: rerank cannot recover it</text>

    <!-- off by default -->
    <g class="anim-node" :class="{ 'is-hidden': s < 3 }" :opacity="s >= 3 ? 1 : 0">
      <rect :x="L - RW / 2" :y="rowY(5) - 4" :width="RW" height="60" rx="10" fill="var(--card)" stroke="var(--slate)" stroke-width="2.5" />
      <text :x="L" :y="rowY(5) + 20" text-anchor="middle" font-weight="750" style="font-size: 17px">Off by default</text>
      <text :x="L" :y="rowY(5) + 44" text-anchor="middle" style="font-size: 15px; fill: var(--muted)">on only if rerankerModelArn is set</text>
    </g>
  </AnimStage>
</template>

<style>
/* chart-animation: a rank change moves on screen, so ease-in-out; the fade is an entrance, so ease-out. */
.rr-glide { transition: transform 1100ms var(--ease-in-out), opacity 350ms var(--ease-out); }
.print-slide-container .rr-glide { transition: none; }
@media (prefers-reduced-motion: reduce) { .rr-glide { transition: opacity 350ms var(--ease-out); } }
</style>
