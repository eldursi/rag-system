<script setup lang="ts">
// Walkthrough: what comes next. 4 workstreams that run in parallel, not one after another.
// Steps: 0 security and access · 1 operations · 2 evaluation on real docs · 3 integration.
import { computed } from 'vue'
import AnimStage from './AnimStage.vue'
import { stroke, tint, type Kind } from './step'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })
const s = computed(() => props.step)

const lanes: { t: string, k: Kind, items: string[][] }[] = [
  { t: 'Security and access', k: 'r', items: [['Authentication'], ['Authorisation'], ['API exposure', 'and subdomain'], ['EU data', 'processing']] },
  { t: 'Operations', k: 'x', items: [['Sync from real', 'documentation'], ['Schedule review'], ['Ownership', 'and support'], ['Monitoring']] },
  { t: 'Evaluation on real docs', k: 'p', items: [['Reference', 'questions'], ['Retrieval and', 'chunking tests'], ['Model, reranking', 'comparisons'], ['Latency and cost']] },
  { t: 'Integration', k: 'q', items: [['Backstage install'], ['Approved', 'agent access']] },
]
const LY = (i: number) => 14 + i * 96
const IX = (j: number) => 262 + j * 158

// Focus + context: earlier lanes fade back to 0.35 while the next one is introduced.
// The final step shows all 4 at full strength, because they run in parallel.
const LAST = lanes.length - 1
const laneOp = (i: number) => s.value < i ? 0 : s.value < LAST && i < s.value ? 0.35 : 1

const captions = [
  'Security and access: who may ask, through which address, in the EU',
  'Operations: real sync, a reviewed schedule, an owner, monitoring',
  'Evaluation on real docs: reference questions and measured choices',
  'Integration: Backstage, and approved agent access; all 4 run in parallel',
]
</script>

<template>
  <AnimStage :step="s" :w="900" :h="400" :caption="captions">
    <!-- lane frame and title first, then its items 60 ms apart, left to right -->
    <g v-for="(l, i) in lanes" :key="l.t" class="ws-lane" :class="{ 'is-hidden': s < i }" :opacity="laneOp(i)">
      <rect x="10" :y="LY(i)" width="880" height="82" rx="12" fill="none" :stroke="stroke(l.k)" :stroke-width="s === i ? 3.5 : 2" class="anim-fade" />
      <rect x="10" :y="LY(i)" width="236" height="82" rx="12" :fill="tint(l.k)" :stroke="stroke(l.k)" :stroke-width="s === i ? 3.5 : 2" class="anim-fade" />
      <text x="128" :y="LY(i) + 47" text-anchor="middle" font-weight="750" style="font-size: 18px">{{ l.t }}</text>
      <g v-for="(it, j) in l.items" :key="j" class="anim-node" :class="{ 'is-hidden': s < i }" :opacity="s >= i ? 1 : 0"
        :style="{ transitionDelay: s === i ? `${150 + j * 60}ms` : '0ms' }">
        <rect :x="IX(j)" :y="LY(i) + 13" width="148" height="56" rx="9" fill="var(--card)" :stroke="stroke(l.k)" stroke-width="1.5" />
        <text v-for="(line, n) in it" :key="n" :x="IX(j) + 74" :y="LY(i) + 46 + (n - (it.length - 1) / 2) * 19" text-anchor="middle"
          font-weight="600" style="font-size: 15px">{{ line }}</text>
      </g>
    </g>
  </AnimStage>
</template>

<style>
/* A lane slides in a short way from the left: entering, so ease-out; opacity and transform only. */
.ws-lane { transition: opacity 350ms var(--ease-out), transform 350ms var(--ease-out); }
.ws-lane.is-hidden { transform: translateX(-20px); }
@media (prefers-reduced-motion: reduce) { .ws-lane.is-hidden { transform: none; } }
</style>
