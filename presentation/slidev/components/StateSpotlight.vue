<script setup lang="ts">
// The sync state machine graph (public/sync-state-machine.svg) with a spotlight per click.
// Each click also zooms the picture onto the phase in focus, so the state names are large enough
// to read from the back of the room (the whole graph at once is too small). Step 0 shows it all.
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
  { say: 'Every failure: notify, release the lease, mark failed, continue', rects: [[20, 560, 325, 955], [1105, 1005, 1990, 1100]] },
]
const ALL: Rect = [0, 0, GW, GH]

const current = computed(() => (props.step >= 1 && props.step <= phases.length ? phases[props.step - 1] : null))
// Always 2 layers, so the clip animates instead of popping. An unused layer shrinks onto layer 1.
const layers = computed<Rect[]>(() => {
  if (!current.value) return [ALL, ALL]
  const r = current.value.rects
  return [r[0], r[1] ?? r[0]]
})
// Zoom: show the bounding box of the focused rectangles, with a margin, as large as the frame allows.
const PAD = 130
const view = computed(() => {
  if (!current.value) return { s: 1, tx: 0, ty: 0 }
  const rs = current.value.rects
  const x1 = Math.min(...rs.map(r => r[0])) - PAD
  const y1 = Math.min(...rs.map(r => r[1])) - PAD
  const x2 = Math.max(...rs.map(r => r[2])) + PAD
  const y2 = Math.max(...rs.map(r => r[3])) + PAD
  // The last phase spans 2 far-apart rectangles: no zoom, the whole graph stays in view.
  const s = rs.length > 1 ? 1 : Math.min(GW / (x2 - x1), GH / (y2 - y1), 2.2)
  const cx = (x1 + x2) / 2
  const cy = (y1 + y2) / 2
  const tx = Math.min(0, Math.max(GW - GW * s, GW / 2 - cx * s)) / GW
  const ty = Math.min(0, Math.max(GH - GH * s, GH / 2 - cy * s)) / GH
  return { s, tx, ty }
})
const stage = computed(() => ({ transform: `translate(${(view.value.tx * 100).toFixed(2)}%, ${(view.value.ty * 100).toFixed(2)}%) scale(${view.value.s.toFixed(3)})`, '--s': view.value.s }))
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
   <div class="stage" :style="stage">
    <img class="base" src="/sync-state-machine.svg" alt="The sync state machine: a GitLab branch and a Confluence branch, each from Export to PublishWatermark, with a shared failure path" />
    <img v-for="(r, i) in layers" :key="i" class="lit" src="/sync-state-machine.svg" alt="" aria-hidden="true" :style="{ clipPath: clip(r) }" />
    <template v-if="current">
      <span v-for="(r, i) in current.rects" :key="`${step}-${i}`" class="glow" :style="frame(r)" />
    </template>
   </div>
  </div>
  <p class="spot-cap">
    <template v-if="current"><b>{{ step }}</b>{{ current.say }}</template>
    <template v-else>7 phases, in the order a run goes through them</template>
  </p>
</template>

<style scoped>
.spot { position: relative; width: 700px; margin: 0 auto; aspect-ratio: 16 / 9; overflow: hidden; border-radius: 8px; border: 2px solid var(--deck-line); }
.stage { position: absolute; inset: 0; transform-origin: 0 0; transition: transform .5s ease; }
.spot img { position: absolute; inset: 0; width: 100%; height: 100%; display: block; border-radius: 8px; background: #fff; }
.lit { transition: clip-path .4s ease; }
.focused .base { filter: grayscale(.8) opacity(.25); }
.base { transition: filter .4s ease; }
.glow { position: absolute; border-radius: 12px; border: calc(3px / var(--s, 1)) solid #e11d48; box-shadow: 0 0 calc(18px / var(--s, 1)) calc(4px / var(--s, 1)) rgba(225, 29, 72, .45); pointer-events: none; animation: in .4s ease-out 1; }
@keyframes in { from { opacity: 0; } to { opacity: 1; } }
.spot-cap { text-align: center; font-size: 20px; margin-top: 0.4rem; min-height: 1.6em; }
.spot-cap b { display: inline-block; background: #e11d48; color: #fff; border-radius: 999px; width: 1.7rem; margin-right: 0.5rem; }
@media (prefers-reduced-motion: reduce) {
  .lit, .base, .stage { transition: none; }
  .glow { animation: none; }
}
</style>
