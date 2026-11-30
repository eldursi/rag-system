<script setup lang="ts">
// The 2 paths on 1 fixed layout, drawn at canvas scale (1 unit = 1 px) so labels stay readable.
// Top row: the question path (blue), left to right. Bottom row: the sync path (green), right to
// left into the index, which feeds the search. `path="request"` shows the top row and the index,
// revealed box by box with `step`. `path="sync"` dims the top row and reveals the sync row.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ path: 'request' | 'sync', step?: number }>(), { step: 99 })

const BLUE = '#0972D3'
const GREEN = '#1D8102'
const W = 164
const H = 128
const X = [0, 194, 388, 582, 776]
const Y1 = 44
const Y2 = 290

type Box = { id: string, x: number, y: number, name: string, lines: string[], colour: string, ext?: boolean }
const request: Box[] = [
  { id: 'q', x: X[0], y: Y1, name: 'Question', lines: ['from an', 'engineer'], colour: BLUE },
  { id: 's', x: X[1], y: Y1, name: 'Search', lines: ['meaning and', 'keyword', 'withdrawn out'], colour: BLUE },
  { id: 'm', x: X[2], y: Y1, name: 'Model', lines: ['reads the', '12 best', 'passages'], colour: BLUE },
  { id: 'c', x: X[3], y: Y1, name: 'Checks', lines: ['a citation?', 'grounded?'], colour: BLUE },
  { id: 'a', x: X[4], y: Y1, name: 'Answer', lines: ['with links,', 'or a refusal'], colour: BLUE },
]
const index: Box = { id: 'i', x: X[1], y: Y2, name: 'Index', lines: ['passages', 'as vectors'], colour: GREEN }
const sync: Box[] = [
  { id: 'src', x: X[4], y: Y2, name: 'Sources', lines: ['GitLab,', 'Confluence'], colour: GREEN, ext: true },
  { id: 'e', x: X[3], y: Y2, name: 'Exporter', lines: ['changed pages', 'only'], colour: GREEN },
  { id: 'b', x: X[2], y: Y2, name: 'Our S3', lines: ['a copy, plus', '1 metadata file'], colour: GREEN },
]

// Reveal order. Request: question 0, search and index 1, model 2, checks 3, answer 4.
const requestStep: Record<string, number> = { q: 0, s: 1, i: 1, m: 2, c: 3, a: 4 }
const syncStep: Record<string, number> = { src: 0, e: 1, b: 2, i: 3 }

const opacity = (id: string) => {
  if (props.path === 'request') return (requestStep[id] ?? 0) <= props.step ? 1 : 0.12
  if (id in syncStep) return syncStep[id] <= props.step ? 1 : 0.12
  return 0.3
}
const showSync = computed(() => props.path === 'sync')
const highlight = (id: string) => props.path === 'sync' && id === 'i' && props.step >= 3
const mid = (b: Box) => b.y + H / 2
</script>

<template>
  <svg class="pd" viewBox="0 0 940 430" role="img"
    :aria-label="path === 'request'
      ? 'Question path: a question goes to the search, which reads the index built ahead of time and drops withdrawn pages; the model reads the 12 best passages; checks ask for a citation and grounding; the answer comes back with links, or a refusal.'
      : 'Sync path: pages leave GitLab and Confluence through our exporter, only when they changed; a copy goes to our S3 bucket with 1 metadata file each; then into the index that the search reads.'"
    font-family="Inter, Helvetica, Arial, sans-serif">
    <rect x="0" y="0" width="940" height="430" fill="#ffffff" />
    <text x="0" y="26" style="font-size: 22px" font-weight="800" :fill="BLUE" :opacity="path === 'request' ? 1 : 0.4">Question path: seconds</text>
    <text v-if="showSync" x="0" y="272" style="font-size: 22px" font-weight="800" :fill="GREEN">Sync path: twice a day</text>
    <text v-else x="0" y="272" style="font-size: 22px" font-weight="800" :fill="GREEN" :opacity="opacity('i')">Built ahead of time</text>

    <!-- request arrows -->
    <g v-for="k in 4" :key="`ra${k}`" :opacity="Math.min(opacity(request[k - 1].id), opacity(request[k].id))" class="fade">
      <line :x1="X[k - 1] + W + 4" :x2="X[k] - 6" :y1="mid(request[0])" :y2="mid(request[0])" :stroke="BLUE" stroke-width="3" />
      <polyline :points="`${X[k] - 18},${mid(request[0]) - 9} ${X[k] - 6},${mid(request[0])} ${X[k] - 18},${mid(request[0]) + 9}`" fill="none" :stroke="BLUE" stroke-width="3" stroke-linejoin="round" />
    </g>
    <!-- index feeds search -->
    <g :opacity="opacity('i')" class="fade">
      <line :x1="X[1] + W / 2" :x2="X[1] + W / 2" :y1="Y2 - 4" :y2="Y1 + H + 8" :stroke="BLUE" stroke-width="3" />
      <polyline :points="`${X[1] + W / 2 - 9},${Y1 + H + 20} ${X[1] + W / 2},${Y1 + H + 8} ${X[1] + W / 2 + 9},${Y1 + H + 20}`" fill="none" :stroke="BLUE" stroke-width="3" stroke-linejoin="round" />
    </g>
    <!-- sync arrows, right to left -->
    <g v-if="showSync">
      <g v-for="(to, k) in [sync[1], sync[2], index]" :key="`sa${k}`" :opacity="opacity(to.id)" class="fade">
        <line :x1="to.x + 190" :x2="to.x + W + 6" :y1="mid(to)" :y2="mid(to)" :stroke="GREEN" stroke-width="3" stroke-dasharray="10 6" />
        <polyline :points="`${to.x + W + 18},${mid(to) - 9} ${to.x + W + 6},${mid(to)} ${to.x + W + 18},${mid(to) + 9}`" fill="none" :stroke="GREEN" stroke-width="3" stroke-linejoin="round" />
      </g>
    </g>

    <g v-for="b in [...request, index, ...(showSync ? sync : [])]" :key="b.id" :opacity="opacity(b.id)" class="fade">
      <rect :x="b.x" :y="b.y" :width="W" :height="H" rx="10" fill="#ffffff" :stroke="b.colour"
        :stroke-width="highlight(b.id) ? 5 : 3" :stroke-dasharray="b.ext ? '9 6' : undefined" />
      <text :x="b.x + W / 2" :y="b.y + 34" text-anchor="middle" style="font-size: 25px" font-weight="800" fill="#16191F">{{ b.name }}</text>
      <text v-for="(l, k) in b.lines" :key="k" :x="b.x + W / 2" :y="b.y + 66 + 26 * k" text-anchor="middle" style="font-size: 21px" fill="#1E3A5F">{{ l }}</text>
    </g>
  </svg>
</template>

<style scoped>
.pd { display: block; width: 100%; max-width: 900px; height: auto; margin: 0.4rem auto 0; }
.fade { transition: opacity .3s ease; }
@media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
</style>
