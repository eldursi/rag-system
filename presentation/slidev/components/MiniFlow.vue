<script setup lang="ts">
// A small left-to-right flow in the same AWS style as ArchDiagram: thin grey boxes, an optional
// official icon on top, the name under it, open arrowheads and black numbered circles on the
// arrows. Used for the GitLab and Confluence connections (2 rows on 1 slide) and the guardrails.
// `focus` (0-based box index list) outlines those boxes and drops the rest to 40% opacity.
// `colour` sets the arrow colour (blue = the question path, green = the sync path, as on
// ArchDiagram); `labels` replaces the numbers in the circles (for example the sync letters).
// An external box with no icon gets the same document glyph as ArchDiagram.
// Sizes: 1 box is 300 units wide. 3 boxes: viewBox 1140 at 760 px (x 0.667); 4 boxes: 1550 at 900 px
// (x 0.58). 30-unit text projects at 25.6 pt at 1920 px in the 4-box flow (floor: 24 pt). Use at most
// 4 boxes at 900 px; 5 boxes fall under the floor. Secondary text is navy, not grey.
import { computed } from 'vue'

type Item = { name: string, lines?: string[], icon?: string, ext?: boolean, tone?: 'red' | 'green' }
const props = withDefaults(defineProps<{ items: Item[], numbered?: boolean, focus?: number[], width?: number, colour?: string, labels?: string[], label?: string }>(), { numbered: true, focus: () => [], width: 900, colour: '#1E3A5F', labels: () => [] })

const BW = 300
const GAP = 110
const hasIcon = computed(() => props.items.some(i => i.icon))
const maxLines = computed(() => Math.max(0, ...props.items.map(i => i.lines?.length ?? 0)))
const BH = computed(() => (hasIcon.value ? 120 : 30) + 50 + maxLines.value * 36 + 20)
const VW = computed(() => props.items.length * BW + (props.items.length - 1) * GAP + 20)
const VH = computed(() => BH.value + 20)
const x = (i: number) => 10 + i * (BW + GAP)
const focused = computed(() => new Set(props.focus))
const op = (i: number) => (focused.value.size === 0 || focused.value.has(i) ? 1 : 0.4)
const focusColour = computed(() => (props.colour === '#1D8102' ? '#1D8102' : '#0972D3'))
const stroke = (i: number, it: Item) => (focused.value.has(i) ? focusColour.value : it.tone === 'red' ? '#D13212' : it.tone === 'green' ? '#1D8102' : '#879196')
</script>

<template>
  <svg class="mf" :style="{ width: `${width}px` }" :viewBox="`0 0 ${VW} ${VH}`" role="img" :aria-label="label ?? items.map(i => `${i.name}: ${(i.lines ?? []).join(', ')}`).join('; then ')" font-family="Inter, Helvetica, Arial, sans-serif">
    <rect x="0" y="0" :width="VW" :height="VH" fill="#ffffff" />
    <g v-for="(it, i) in items" :key="i" :opacity="op(i)" class="fade">
      <rect :x="x(i)" y="10" :width="BW" :height="BH" rx="8" fill="#ffffff" :stroke="stroke(i, it)" stroke-width="2.5" :stroke-dasharray="it.ext ? '9 6' : undefined" />
      <image v-if="it.icon" :href="`/icons/${it.icon}.svg`" :x="x(i) + BW / 2 - 40" y="34" width="80" height="80" />
      <g v-else-if="hasIcon">
        <rect :x="x(i) + BW / 2 - 30" y="38" width="60" height="72" rx="4" fill="#ffffff" stroke="#545B64" stroke-width="3" />
        <line v-for="k in 4" :key="k" :x1="x(i) + BW / 2 - 18" :x2="x(i) + BW / 2 + 18" :y1="48 + k * 12" :y2="48 + k * 12" stroke="#545B64" stroke-width="3" />
      </g>
      <text :x="x(i) + BW / 2" :y="(hasIcon ? 120 : 30) + 50" text-anchor="middle" style="font-size: 30px" font-weight="700" fill="#16191F">{{ it.name }}</text>
      <text v-for="(l, k) in it.lines ?? []" :key="k" :x="x(i) + BW / 2" :y="(hasIcon ? 120 : 30) + 50 + 38 * (k + 1)" text-anchor="middle" style="font-size: 30px" fill="#1E3A5F">{{ l }}</text>
    </g>
    <g v-for="i in items.length - 1" :key="`a${i}`" :opacity="Math.min(op(i - 1), op(i))" class="fade">
      <line :x1="x(i - 1) + BW + 8" :x2="x(i) - 8" :y1="10 + BH / 2" :y2="10 + BH / 2" :stroke="colour" stroke-width="3" />
      <polyline :points="`${x(i) - 24},${10 + BH / 2 - 10} ${x(i) - 8},${10 + BH / 2} ${x(i) - 24},${10 + BH / 2 + 10}`" fill="none" :stroke="colour" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <g v-if="numbered">
        <circle :cx="x(i) - GAP / 2 - 4" :cy="10 + BH / 2 - 34" r="22" fill="#232F3E" />
        <text :x="x(i) - GAP / 2 - 4" :y="10 + BH / 2 - 24" text-anchor="middle" style="font-size: 28px" font-weight="700" fill="#ffffff">{{ labels[i - 1] ?? i }}</text>
      </g>
    </g>
  </svg>
</template>

<style scoped>
.mf { display: block; height: auto; margin: 0 auto; max-width: 100%; }
.fade { transition: opacity .3s ease; }
@media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
</style>
