<script setup lang="ts">
// The header of the 8 "How RAG works" slides: a step badge, the phase tag and an 8-part progress
// bar. Steps 1 to 4 are indexing (green, the sync path colour); 5 to 8 answering (blue, the question
// path colour). Without `n` it shows the recap badge.
import { computed } from 'vue'

const props = defineProps<{ n?: number }>()
const answering = computed(() => (props.n ?? 0) > 4)
</script>

<template>
  <div class="sh">
    <span class="sh-badge">{{ n ? `STEP ${n} OF 8` : 'RECAP' }}</span>
    <span v-if="n" class="sh-phase" :class="{ ans: answering }">{{ answering ? 'ANSWERING · EVERY QUESTION' : 'INDEXING · AHEAD OF TIME' }}</span>
    <span v-if="n" class="sh-bar" :aria-label="`step ${n} of 8`">
      <span v-for="k in 8" :key="k" class="seg" :class="{ 'seg-done': k < n, 'seg-cur': k === n, 'seg-ans': k > 4 }" />
    </span>
  </div>
</template>

<style scoped>
.sh { display: flex; align-items: center; gap: 0.6rem; margin-bottom: 0.2rem; }
.sh-badge { background: #16191F; color: #fff; font-size: 18px; font-weight: 800; letter-spacing: 0.08em; border-radius: 999px; padding: 0.2rem 0.8rem; }
.sh-phase { font-size: 18px; font-weight: 800; letter-spacing: 0.08em; color: #1D8102; border: 2px solid #1D8102; border-radius: 999px; padding: 0.1rem 0.7rem; }
.sh-phase.ans { color: #0972D3; border-color: #0972D3; }
.sh-bar { margin-left: auto; display: inline-flex; flex-wrap: nowrap; align-items: center; gap: 5px; }
.sh-bar .seg { display: block; flex: none; width: 26px; height: 7px; border-radius: 4px; background: #D5E3F2; }
.sh-bar .seg-done { background: #1E3A5F; }
.sh-bar .seg-cur { background: #1D8102; width: 40px; }
.sh-bar .seg-cur.seg-ans { background: #0972D3; }
:global(html.dark) .sh-badge { background: #e6edf3; color: #0d1117; }
:global(html.dark) .sh-bar .seg { background: #2b3a4d; }
:global(html.dark) .sh-bar .seg-done { background: #a9c7ec; }
</style>
