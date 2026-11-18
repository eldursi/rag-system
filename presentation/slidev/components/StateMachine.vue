<script setup lang="ts">
// The sync state machine, redrawn in the AWS blog style (white background, thin grey boxes, open
// arrowheads, black numbered circles). It shows the GitLab branch in full: 15 states, plus the 3
// end states the whole run shares. The Confluence branch is the same 15 states with the suffix
// -confluence, so it is 1 box here. State names drop the -gitlab suffix to stay readable.
// Source of the states and transitions: presentation/slidev/sync-states-notes.md (from the
// synthesized RagIngestionStack template).
//
// `focus` lists the numbered parts in focus. Focused boxes get a thin coloured outline and the rest
// drop to 40% opacity. Nothing else changes: no zoom, no blur, no glow.
// Every style is an SVG attribute, so the same markup saved as public/sync-state-machine.svg
// renders on its own.
// Sizes: the viewBox is 1880 wide and the slide shows it 920 px wide, so 26-unit text projects at
// about 25 px on a 1920 px screen (floor: 24 px).
import { computed } from 'vue'

const props = withDefaults(defineProps<{ focus?: number[] }>(), { focus: () => [] })

type Kind = 'task' | 'choice' | 'end'
type State = { id: string, x: number, y: number, w: number, name: string, kind: Kind, part: number, h?: number, sub?: string, error?: boolean }
const H = 62
const states: State[] = [
  { id: 'start', x: 100, y: 58, w: 170, name: 'Start', kind: 'end', part: 1 },
  { id: 'export', x: 20, y: 150, w: 330, name: 'Export', kind: 'task', part: 1, error: true },
  { id: 'owned', x: 20, y: 262, w: 330, name: 'SourceOwned?', kind: 'choice', part: 1 },
  { id: 'conflict', x: 20, y: 374, w: 330, name: 'NotifyConflict', kind: 'task', part: 1 },
  { id: 'startJob', x: 420, y: 262, w: 300, name: 'StartIngestionJob', kind: 'task', part: 2, error: true },
  { id: 'wait', x: 420, y: 374, w: 300, name: 'WaitIngestion', kind: 'task', part: 2 },
  { id: 'get', x: 420, y: 486, w: 300, name: 'GetIngestionJob', kind: 'task', part: 2, error: true },
  { id: 'done', x: 790, y: 486, w: 300, name: 'IngestionDone?', kind: 'choice', part: 2, error: true },
  { id: 'complete', x: 790, y: 598, w: 300, name: 'ExportComplete?', kind: 'choice', part: 3 },
  { id: 'commit', x: 1160, y: 598, w: 300, name: 'CommitSource', kind: 'task', part: 3, error: true },
  { id: 'publish', x: 1160, y: 710, w: 300, name: 'PublishWatermark', kind: 'task', part: 3, error: true },
  { id: 'incomplete', x: 420, y: 598, w: 300, name: 'NotifyIncomplete', kind: 'task', part: 4 },
  { id: 'release', x: 420, y: 710, w: 300, name: 'ReleaseLock', kind: 'task', part: 4 },
  { id: 'notifyFail', x: 40, y: 830, w: 300, name: 'NotifyFailure', kind: 'task', part: 5 },
  { id: 'releaseFail', x: 400, y: 830, w: 340, name: 'ReleaseLockOnFailure', kind: 'task', part: 5 },
  { id: 'markFailed', x: 810, y: 830, w: 260, name: 'MarkFailed', kind: 'task', part: 5 },
  { id: 'confluence', x: 1530, y: 262, w: 330, h: 90, name: 'Confluence branch', sub: 'the same 15 states', kind: 'task', part: 6 },
  { id: 'any', x: 1530, y: 402, w: 330, name: 'AnyBranchFailed?', kind: 'choice', part: 6 },
  { id: 'ok', x: 1530, y: 514, w: 330, name: 'SyncComplete', kind: 'end', part: 6 },
  { id: 'failed', x: 1160, y: 514, w: 300, name: 'SyncFailed', kind: 'end', part: 6 },
]

// Transitions. `label` names the choice outcome; `lx`, `ly` and `anchor` place it.
type Edge = { d: string, part: number, label?: string, lx?: number, ly?: number, anchor?: 'start' | 'middle' | 'end', next?: boolean }
const edges: Edge[] = [
  { d: 'M185,108 L185,148', part: 1 },
  { d: 'M185,212 L185,260', part: 1 },
  { d: 'M185,324 L185,372', part: 1, label: 'locked', lx: 198, ly: 358, anchor: 'start' },
  { d: 'M350,293 L418,293', part: 2, label: 'free', lx: 384, ly: 330, anchor: 'middle' },
  { d: 'M570,324 L570,372', part: 2 },
  { d: 'M570,436 L570,484', part: 2 },
  { d: 'M720,517 L788,517', part: 2 },
  { d: 'M940,486 L940,405 L722,405', part: 2, label: 'running', lx: 832, ly: 393, anchor: 'middle' },
  { d: 'M940,548 L940,596', part: 3, label: 'done, 0 failed', lx: 954, ly: 582, anchor: 'start' },
  { d: 'M1090,629 L1158,629', part: 3, label: 'yes', lx: 1124, ly: 666, anchor: 'middle' },
  { d: 'M1310,660 L1310,708', part: 3 },
  { d: 'M790,629 L722,629', part: 4, label: 'no', lx: 756, ly: 666, anchor: 'middle' },
  { d: 'M570,660 L570,708', part: 4 },
  { d: 'M340,861 L398,861', part: 5 },
  { d: 'M740,861 L808,861', part: 5 },
  { d: 'M1695,352 L1695,400', part: 6 },
  { d: 'M1695,464 L1695,512', part: 6, label: 'no', lx: 1708, ly: 498, anchor: 'start' },
  { d: 'M1530,433 L1310,433 L1310,512', part: 6, label: 'yes', lx: 1420, ly: 421, anchor: 'middle' },
  // "next source": the branch ends and the run hands on to the Confluence branch.
  { d: 'M185,436 L185,476', part: 1, next: true, label: 'next source', lx: 198, ly: 470, anchor: 'start' },
  { d: 'M720,741 L784,741', part: 4, next: true, label: 'next source', lx: 794, ly: 750, anchor: 'start' },
  { d: 'M1460,741 L1524,741', part: 3, next: true, label: 'next source', lx: 1534, ly: 750, anchor: 'start' },
  { d: 'M1070,861 L1134,861', part: 5, next: true, label: 'next source', lx: 1144, ly: 870, anchor: 'start' },
]

// Black numbered circles, 1 per part, on the top-left corner of the part's first box.
const parts: { n: number, x: number, y: number }[] = [
  { n: 1, x: 100, y: 58 }, { n: 2, x: 420, y: 262 }, { n: 3, x: 790, y: 598 },
  { n: 4, x: 420, y: 598 }, { n: 5, x: 40, y: 830 }, { n: 6, x: 1530, y: 262 },
]

function head(d: string) {
  const pts = [...d.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map(m => [Number(m[1]), Number(m[2])])
  const [x1, y1] = pts[pts.length - 2]
  const [x2, y2] = pts[pts.length - 1]
  const a = Math.atan2(y2 - y1, x2 - x1)
  const bx = x2 - 15 * Math.cos(a)
  const by = y2 - 15 * Math.sin(a)
  const p = (x: number, y: number) => `${x.toFixed(1)},${y.toFixed(1)}`
  return [p(bx + 8 * Math.sin(a), by - 8 * Math.cos(a)), p(x2, y2), p(bx - 8 * Math.sin(a), by + 8 * Math.cos(a))].join(' ')
}

const focused = computed(() => new Set(props.focus))
const on = (part: number) => focused.value.size === 0 || focused.value.has(part)
const fill = (k: Kind) => (k === 'choice' ? '#FDF3E1' : k === 'end' ? '#F2F3F3' : '#FFFFFF')
</script>

<template>
  <svg class="sm" viewBox="0 0 1880 900" role="img" aria-label="The sync state machine: the GitLab branch in full, the Confluence branch as 1 box, and the end of the run" xmlns="http://www.w3.org/2000/svg" font-family="Inter, Helvetica, Arial, sans-serif">
    <rect x="0" y="0" width="1880" height="900" fill="#ffffff" />

    <!-- legend, top right -->
    <g style="font-size: 25px" fill="#16191F">
      <rect x="1160" y="40" width="54" height="34" rx="4" fill="#FFFFFF" stroke="#879196" stroke-width="2" />
      <text x="1226" y="66">task</text>
      <rect x="1310" y="40" width="54" height="34" rx="4" fill="#FDF3E1" stroke="#879196" stroke-width="2" />
      <text x="1376" y="66">choice</text>
      <rect x="1490" y="40" width="54" height="34" rx="17" fill="#F2F3F3" stroke="#879196" stroke-width="2" />
      <text x="1556" y="66">start or end</text>
      <circle cx="1187" cy="117" r="10" fill="#D13212" />
      <text x="1226" y="126">on an error, go to part 5, the failure path</text>
      <text x="1226" y="178">GitLab branch shown; names end in -gitlab</text>
    </g>

    <!-- transitions -->
    <g v-for="(e, i) in edges" :key="`e${i}`" :opacity="on(e.part) ? 1 : 0.4" class="fade">
      <path :d="e.d" fill="none" :stroke="e.next ? '#879196' : '#414D5C'" stroke-width="2.5" :stroke-dasharray="e.next ? '8 6' : undefined" stroke-linejoin="round" />
      <polyline :points="head(e.d)" fill="none" :stroke="e.next ? '#879196' : '#414D5C'" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
      <text v-if="e.label" :x="e.lx" :y="e.ly" :text-anchor="e.anchor" style="font-size: 25px" :font-style="e.next ? 'italic' : 'normal'" :fill="e.next ? '#545B64' : '#16191F'">{{ e.label }}</text>
    </g>

    <!-- states -->
    <g v-for="s in states" :key="s.id" :opacity="on(s.part) ? 1 : 0.4" class="fade">
      <rect :x="s.x" :y="s.y" :width="s.w" :height="s.h ?? (s.id === 'start' ? 50 : H)" :rx="s.kind === 'end' ? (s.id === 'start' ? 25 : 31) : 6"
        :fill="fill(s.kind)" :stroke="focused.has(s.part) ? '#0972D3' : '#879196'" stroke-width="2.5" />
      <text :x="s.x + s.w / 2" :y="s.y + (s.sub ? 38 : (s.id === 'start' ? 34 : 40))" text-anchor="middle" style="font-size: 26px" font-weight="600" fill="#16191F">{{ s.name }}</text>
      <text v-if="s.sub" :x="s.x + s.w / 2" :y="s.y + 72" text-anchor="middle" style="font-size: 25px" fill="#414D5C">{{ s.sub }}</text>
      <circle v-if="s.error" :cx="s.x + s.w - 4" :cy="s.y + 4" r="10" fill="#D13212" />
    </g>

    <!-- numbered parts -->
    <g v-for="p in parts" :key="`p${p.n}`" :opacity="on(p.n) ? 1 : 0.4" class="fade">
      <circle :cx="p.x" :cy="p.y" r="20" fill="#232F3E" />
      <text :x="p.x" :y="p.y + 9" text-anchor="middle" style="font-size: 26px" font-weight="700" fill="#ffffff">{{ p.n }}</text>
    </g>
  </svg>
</template>

<style scoped>
.sm { display: block; width: 920px; height: auto; margin: 0 auto; border: 1px solid #d5dbdb; }
.fade { transition: opacity .3s ease; }
html.dark .sm { border-color: #34404d; }
@media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
</style>
