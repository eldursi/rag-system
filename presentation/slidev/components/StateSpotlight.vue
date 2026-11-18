<script setup lang="ts">
// The sync state machine graph (public/sync-state-machine.svg) with a spotlight per click.
// 2 copies of the same image sit on top of each other: the bottom copy is greyed out, the top
// copies are clipped to the phase in focus, so that region shows in full colour. The clip
// rectangles are in the image's own units (a 2000 x 1125 grid, 16:9) and follow the 7 numbered
// badges drawn in the image. Step 0 shows the whole graph lit.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })

type Rect = [number, number, number, number] // x1, y1, x2, y2
const GW = 2000
const GH = 1125
const phases: { say: string, rects: Rect[] }[] = [
  { say: 'Take the lease, or skip the source', rects: [[365, 120, 950, 330]] },
  { say: 'Export only the changed files', rects: [[365, 120, 670, 215]] },
  { say: 'Start the KB job, then poll', rects: [[360, 312, 700, 675]] },
  { say: 'Commit: watermark and lease, 1 transaction', rects: [[360, 680, 700, 865]] },
  { say: 'Publish the watermark metric', rects: [[360, 862, 700, 955]] },
  { say: 'Incomplete run: alert, release the lease', rects: [[680, 695, 950, 875]] },
  { say: 'Every failure: notify, release, mark, go on', rects: [[20, 560, 325, 955], [1105, 1005, 1990, 1100]] },
]
const ALL: Rect = [0, 0, GW, GH]

const current = computed(() => (props.step >= 1 && props.step <= phases.length ? phases[props.step - 1] : null))
// Always 2 layers, so the clip animates instead of popping. An unused layer shrinks onto layer 1.
const layers = computed<Rect[]>(() => {
  if (!current.value) return [ALL, ALL]
  const r = current.value.rects
  return [r[0], r[1] ?? r[0]]
})
function clip([x1, y1, x2, y2]: Rect) {
  const p = (v: number, t: number) => `${((v / t) * 100).toFixed(2)}%`
  return `inset(${p(y1, GH)} ${p(GW - x2, GW)} ${p(GH - y2, GH)} ${p(x1, GW)} round 10px)`
}
function frame([x1, y1, x2, y2]: Rect) {
  return { left: `${(x1 / GW) * 100}%`, top: `${(y1 / GH) * 100}%`, width: `${((x2 - x1) / GW) * 100}%`, height: `${((y2 - y1) / GH) * 100}%` }
}
</script>

<template>
  <div class="spot" :class="{ focused: !!current }">
    <img class="base" src="/sync-state-machine.svg" alt="The sync state machine: a GitLab branch and a Confluence branch, each from Export to PublishWatermark, with a shared failure path" />
    <img v-for="(r, i) in layers" :key="i" class="lit" src="/sync-state-machine.svg" alt="" aria-hidden="true" :style="{ clipPath: clip(r) }" />
    <template v-if="current">
      <span v-for="(r, i) in current.rects" :key="`${step}-${i}`" class="glow" :style="frame(r)" />
    </template>
  </div>
  <p class="spot-cap">
    <template v-if="current"><b>{{ step }}</b>{{ current.say }}</template>
    <template v-else>7 phases, in the order a run walks them</template>
  </p>
</template>

<style scoped>
.spot { position: relative; width: 690px; margin: 0 auto; aspect-ratio: 16 / 9; }
.spot img { position: absolute; inset: 0; width: 100%; height: 100%; display: block; border-radius: 8px; background: #fff; }
.base { border: 2px solid var(--deck-line); }
.lit { transition: clip-path .4s ease; }
.focused .base { filter: grayscale(.8) opacity(.25); }
.base { transition: filter .4s ease; }
.glow { position: absolute; border-radius: 12px; border: 3px solid #e11d48; box-shadow: 0 0 18px 4px rgba(225, 29, 72, .45); pointer-events: none; animation: in .4s ease-out 1; }
@keyframes in { from { opacity: 0; } to { opacity: 1; } }
.spot-cap { text-align: center; font-size: 20px; margin-top: 0.6rem; min-height: 1.6em; }
.spot-cap b { display: inline-block; background: #e11d48; color: #fff; border-radius: 999px; width: 1.7rem; margin-right: 0.5rem; }
@media (prefers-reduced-motion: reduce) {
  .lit, .base { transition: none; }
  .glow { animation: none; }
}
</style>
