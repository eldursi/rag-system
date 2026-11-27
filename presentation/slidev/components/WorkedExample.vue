<script setup lang="ts">
// 1 question from start to finish in 7 boxes: question, numbers, chunks, model input, draft,
// grounding, answer. `variant="refusal"` draws a question the docs cannot answer.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ step?: number, variant?: 'answer' | 'refusal' }>(), { step: 0, variant: 'answer' })

type Line = { t: string, b?: boolean, c?: string, mono?: boolean, u?: boolean }
type Box = { x: number, y: number, w: number, h: number, title: string, lines: Line[], base?: string }
type Chunk = { y: number, h: number, lines: string[], drop: boolean }
const NAVY = '#1E3A5F'
const GREEN = '#1D8102'
const AMBER = '#B45309'
const Y1 = 10
const H1 = 330
const Y2 = 410
const H2 = 270
const G = 70
const W2 = (1780 - 3 * G) / 4
const x2 = (i: number) => 10 + i * (W2 + G)
const answerBoxes: Box[] = [
  { x: 10, y: Y1, w: 520, h: H1, title: 'Question', lines: [{ t: '"What is the incident' }, { t: 'response process and' }, { t: 'who owns it?"' }] },
  { x: 600, y: Y1, w: 470, h: H1, title: '1024 numbers', lines: [{ t: 'Titan Text' }, { t: 'Embeddings V2' }, { t: '[-0.072, 0.027, …]', mono: true, c: NAVY }, { t: 'the first 2 of 1024', c: NAVY }] },
  { x: 1140, y: Y1, w: 650, h: H1, title: '12 best chunks', lines: [] },
  { x: x2(0), y: Y2, w: W2, h: H2, title: 'Model gets', lines: [{ t: 'Haiku 4.5 reads' }, { t: 'the question,' }, { t: 'the passages and' }, { t: 'the rule: cite them' }] },
  { x: x2(1), y: Y2, w: W2, h: H2, title: 'Draft', lines: [{ t: '"… The incident' }, { t: 'response process' }, { t: 'is owned by the' }, { t: 'SRE team." [1]' }] },
  { x: x2(2), y: Y2, w: W2, h: H2, title: 'Grounding', lines: [{ t: 'score 0.7 or more:' }, { t: 'pass', b: true, c: GREEN }, { t: 'below 0.7:' }, { t: 'the refusal', b: true, c: AMBER }] },
  { x: x2(3), y: Y2, w: W2, h: H2, title: 'Answer', base: GREEN, lines: [{ t: 'The SRE team' }, { t: 'owns it.' }, { t: '[1] Incident', b: true, c: GREEN, u: true }, { t: 'Response Runbook', b: true, c: GREEN, u: true }] },
]
// The chunks inside box 3: 2 from the current runbook, 1 from the deprecated old page.
const answerChunks: Chunk[] = [
  { y: Y1 + 96, h: 56, lines: ['Escalation path: on-call, IC'], drop: false },
  { y: Y1 + 160, h: 56, lines: ['Owner: SRE, SEV1 to SEV3'], drop: false },
  { y: Y1 + 224, h: 96, lines: ['✕ Old runbook: another team', 'deprecated, so dropped'], drop: true },
]

// The refusal variant: the same grid; row 1 is question, search, draft.
const refusalBoxes: Box[] = [
  { x: 10, y: Y1, w: 520, h: H1, title: 'Question', lines: [{ t: '"What is the office' }, { t: 'Wi-Fi password policy' }, { t: 'for guests at the' }, { t: 'Lisbon site?"' }] },
  { x: 600, y: Y1, w: 650, h: H1, title: '12 best chunks', lines: [{ t: 'from the sample pages' }] },
  { x: 1320, y: Y1, w: 470, h: H1, title: 'Draft', lines: [{ t: 'Haiku 4.5 writes' }, { t: 'a reply, but it' }, { t: 'cites 0 passages', b: true, c: AMBER }] },
  { x: x2(0), y: Y2, w: W2, h: H2, title: 'Grounding', lines: [{ t: 'not run', b: true, c: AMBER }, { t: 'no citation,' }, { t: 'so nothing' }, { t: 'to score' }] },
  { x: x2(1), y: Y2, w: W2, h: H2, title: 'User sees', base: AMBER, lines: [{ t: '"I couldn\'t find a' }, { t: 'grounded answer' }, { t: 'in the docs."' }, { t: 'no links', b: true, c: AMBER }] },
  { x: x2(2), y: Y2, w: W2, h: H2, title: 'Audit record', lines: [{ t: 'outcome: refused', mono: true }, { t: 'no-evidence', mono: true }, { t: 'kept 1 month' }] },
  { x: x2(3), y: Y2, w: W2, h: H2, title: 'RefusalRate', lines: [{ t: '50 % or more' }, { t: 'refused in 1 hour:' }, { t: 'an email to' }, { t: 'OpsAlerts' }] },
]
const refusalChunks: Chunk[] = [
  { y: Y1 + 150, h: 104, lines: ['✕ No page mentions', 'Wi-Fi or Lisbon'], drop: true },
]
const refusal = props.variant === 'refusal'
const boxes = refusal ? refusalBoxes : answerBoxes
const chunks = refusal ? refusalChunks : answerChunks
// The box that holds the chunks: box 3 in the answer, box 2 in the refusal.
const chunkBox = boxes[refusal ? 1 : 2]

// Icon tile per box title: a tinted square with a small line icon, as on the RAG slides.
type Tile = { tint: string, ink: string, kind: 'user' | 'vector' | 'search' | 'model' | 'doc' | 'check' | 'answer' | 'cross' | 'log' | 'bell' }
const BLUE_T = { tint: '#E8F1FC', ink: '#0972D3' }
const GREEN_T = { tint: '#E6F4E4', ink: GREEN }
const PURPLE_T = { tint: '#F1E9FB', ink: '#7B3FE4' }
const AMBER_T = { tint: '#FDF1E3', ink: AMBER }
const TILES: Record<string, Tile> = {
  'Question': { ...BLUE_T, kind: 'user' },
  '1024 numbers': { ...BLUE_T, kind: 'vector' },
  '12 best chunks': { ...GREEN_T, kind: 'search' },
  'Model gets': { ...PURPLE_T, kind: 'model' },
  'Draft': { ...PURPLE_T, kind: 'doc' },
  'Grounding': { ...GREEN_T, kind: 'check' },
  'Answer': { ...GREEN_T, kind: 'answer' },
  'User sees': { ...AMBER_T, kind: 'cross' },
  'Audit record': { ...BLUE_T, kind: 'log' },
  'RefusalRate': { ...AMBER_T, kind: 'bell' },
}
const tile = (b: Box) => TILES[b.title]
const EDGE = '#C9D8EA'

const op = (i: number) => (props.step === 0 || props.step >= 8 || props.step === i + 1 ? 1 : 0.4)
const stroke = (i: number) => (props.step === i + 1 ? '#0972D3' : boxes[i].base ?? EDGE)
const answerSay = [
  'The live question of 2026-11-18, on the seed pages',
  'The question, as an employee typed it',
  'Titan Text Embeddings V2 turns the question into 1024 numbers',
  'The search finds the 12 best chunks; the deprecated old page is dropped',
  'Haiku 4.5 gets the question, the passages and the rule: use only these, cite them',
  'The model writes a draft that cites passage [1]',
  'The grounding check: 0.7 or more passes; below 0.7 the user gets the refusal',
  'The answer goes back with a link to the runbook',
  'Steps 2 and 3: our search. 4 and 5: 1 Bedrock call. 2 more calls check the answer.',
]
const refusalSay = [
  'The live-demo question that the docs cannot answer, in dev on 26 November',
  'The question, as asked in the live demo',
  'The search still returns the 12 best chunks. No page mentions Wi-Fi or Lisbon',
  'Haiku 4.5 writes a reply, but it cites no passage',
  'No citation, so nothing to score: the service refuses before the grounding check',
  'The user gets the fixed sentence and no links',
  'The audit record keeps the outcome, refused, and the reason, no-evidence',
  'Many refusals in 1 hour start the RefusalRate alarm, which emails OpsAlerts',
  'From question to refusal in 1.9 s, with no link',
]
const say = computed(() => (refusal ? refusalSay : answerSay)[Math.min(props.step, 8)])
const ariaAnswer = "7 steps. The question 'What is the incident response process and who owns it?' becomes 1024 numbers with Titan Text Embeddings V2. The search finds the 12 best chunks; an old runbook that names another team is deprecated, so it is dropped. Haiku 4.5 gets the question, the passages and the rule to cite them, and writes a draft. The grounding check passes a score of 0.7 or more; below that the user gets the refusal. The answer says the SRE team owns it and links to the Incident Response Runbook."
const ariaRefusal = "7 steps. The question 'What is the office Wi-Fi password policy for guests at the Lisbon site?' goes to the search, which returns the 12 best chunks from the sample pages; no page mentions Wi-Fi or Lisbon. Haiku 4.5 writes a reply that cites 0 passages. With no citation there is nothing to score, so the grounding check does not run. The user sees 'I couldn't find a grounded answer in the docs.' with no links. The audit record keeps outcome refused and the reason no-evidence, kept 1 month. 50 % or more refused in 1 hour starts the RefusalRate alarm, an email to OpsAlerts."
const aria = refusal ? ariaRefusal : ariaAnswer
// 1 filter id per variant: slides 6 and 12 both mount this component, and a hidden slide's filter cannot paint the other.
const shadowId = `we-shadow-${props.variant}`

function head(xt: number, yt: number, dx: number, dy: number) {
  const L = 16
  const w = 10
  const bx = xt - L * dx
  const by = yt - L * dy
  return `${bx + w * dy},${by - w * dx} ${xt},${yt} ${bx - w * dy},${by + w * dx}`
}
// Arrows into box i (1 to 6): row 1 left to right, a return from box 3 to box 4, row 2 left to right.
const arrows = computed(() => {
  const a: { to: number, d: string, h: string }[] = []
  for (const i of [1, 2]) {
    const yy = Y1 + H1 / 2
    a.push({ to: i, d: `M${boxes[i - 1].x + boxes[i - 1].w + 6},${yy} L${boxes[i].x - 6},${yy}`, h: head(boxes[i].x - 6, yy, 1, 0) })
  }
  const bx = boxes[2].x + boxes[2].w / 2
  const tx = boxes[3].x + boxes[3].w / 2
  a.push({ to: 3, d: `M${bx},${Y1 + H1 + 6} L${bx},${Y1 + H1 + 45} L${tx},${Y1 + H1 + 45} L${tx},${Y2 - 6}`, h: head(tx, Y2 - 6, 0, 1) })
  for (const i of [4, 5, 6]) {
    const yy = Y2 + H2 / 2
    a.push({ to: i, d: `M${boxes[i - 1].x + boxes[i - 1].w + 6},${yy} L${boxes[i].x - 6},${yy}`, h: head(boxes[i].x - 6, yy, 1, 0) })
  }
  return a
})
</script>

<template>
  <div class="we-wrap">
    <svg class="we" viewBox="-24 -24 1848 714" role="img" :aria-label="aria" font-family="Inter, Helvetica, Arial, sans-serif">
      <defs>
        <filter :id="shadowId" x="-10%" y="-10%" width="120%" height="130%">
          <feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#1E3A5F" flood-opacity="0.12" />
        </filter>
      </defs>
      <rect x="-24" y="-24" width="1848" height="714" rx="28" fill="#ffffff" />

      <g v-for="(ar, k) in arrows" :key="`a${k}`" :opacity="Math.min(op(ar.to - 1), op(ar.to))" class="fade">
        <path :d="ar.d" fill="none" stroke="#0972D3" stroke-width="3" stroke-linejoin="round" />
        <polyline :points="ar.h" fill="none" stroke="#0972D3" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      </g>

      <g v-for="(b, i) in boxes" :key="`b${i}`" :opacity="op(i)" class="fade">
        <rect :x="b.x" :y="b.y" :width="b.w" :height="b.h" rx="20" fill="#ffffff" :stroke="stroke(i)" stroke-width="3" :filter="`url(#${shadowId})`" />
        <!-- icon tile, then the title -->
        <g v-if="tile(b)" :transform="`translate(${b.x + 22}, ${b.y + 22})`" fill="none" :stroke="tile(b).ink" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round">
          <rect width="56" height="56" rx="14" :fill="tile(b).tint" stroke="none" />
          <image v-if="tile(b).kind === 'model'" href="/icons/model.svg" x="10" y="10" width="36" height="36" />
          <g v-else-if="tile(b).kind === 'user'"><circle cx="28" cy="22" r="8" /><path d="M14 45 Q28 25 42 45 Z" /></g>
          <text v-else-if="tile(b).kind === 'vector'" x="28" y="36" text-anchor="middle" style="font-size: 19px" font-weight="700" font-family="Menlo, monospace" :fill="tile(b).ink" stroke="none">[··]</text>
          <g v-else-if="tile(b).kind === 'search'"><circle cx="25" cy="25" r="10" stroke-width="4" /><line x1="33" y1="33" x2="43" y2="43" stroke-width="5" /></g>
          <g v-else-if="tile(b).kind === 'doc' || tile(b).kind === 'answer'">
            <path d="M18 11 h14 l7 7 v27 h-21 z" /><line x1="23" y1="27" x2="34" y2="27" /><line x1="23" y1="35" x2="34" y2="35" />
            <g v-if="tile(b).kind === 'answer'"><circle cx="41" cy="42" r="9" :fill="tile(b).ink" stroke="none" /><text x="41" y="48" text-anchor="middle" style="font-size: 14px" font-weight="700" fill="#ffffff" stroke="none">1</text></g>
          </g>
          <g v-else-if="tile(b).kind === 'check'"><path d="M28 10 L43 16 V28 C43 37 36 43 28 46 C20 43 13 37 13 28 V16 Z" /><path d="M21 28 L26 33 L35 23" /></g>
          <g v-else-if="tile(b).kind === 'cross'"><path d="M19 19 L37 37 M37 19 L19 37" stroke-width="5" /></g>
          <g v-else-if="tile(b).kind === 'log'"><line x1="16" y1="18" x2="40" y2="18" /><line x1="16" y1="28" x2="40" y2="28" /><line x1="16" y1="38" x2="32" y2="38" /></g>
          <g v-else-if="tile(b).kind === 'bell'"><path d="M18 38 V27 C18 20 22 16 28 16 C34 16 38 20 38 27 V38 Z" /><line x1="14" y1="38" x2="42" y2="38" /><line x1="25" y1="44" x2="31" y2="44" /></g>
        </g>
        <text :x="b.x + 92" :y="b.y + 62" style="font-size: 36px" font-weight="700" fill="#16191F">{{ b.title }}</text>
        <!-- step badge on the top-left corner -->
        <circle :cx="b.x + 6" :cy="b.y + 6" r="22" fill="#16191F" />
        <text :x="b.x + 6" :y="b.y + 16" text-anchor="middle" style="font-size: 26px" font-weight="700" fill="#ffffff">{{ i + 1 }}</text>
        <text v-for="(l, k) in b.lines" :key="k" :x="b.x + 24" :y="b.y + 122 + k * 42" :style="{ fontSize: '34px' }" :font-weight="l.b ? 700 : 400" :font-family="l.mono ? 'Menlo, monospace' : undefined" :text-decoration="l.u ? 'underline' : undefined" :fill="l.c ?? '#16191F'">{{ l.t }}</text>
      </g>

      <!-- the chunks inside the search box -->
      <g :opacity="op(boxes.indexOf(chunkBox))" class="fade">
        <g v-for="(c, k) in chunks" :key="`c${k}`">
          <rect :x="chunkBox.x + 20" :y="c.y" :width="chunkBox.w - 40" :height="c.h" rx="12" :fill="c.drop ? '#ffffff' : '#F3F8FE'" :stroke="c.drop ? AMBER : EDGE" stroke-width="2.5" :stroke-dasharray="c.drop ? '9 6' : undefined" />
          <text v-for="(t, j) in c.lines" :key="j" :x="chunkBox.x + 40" :y="c.y + 39 + j * 42" style="font-size: 34px" :font-weight="c.drop && j === 0 ? 700 : 400" :fill="c.drop ? AMBER : '#16191F'">{{ t }}</text>
        </g>
      </g>
    </svg>
    <p class="we-cap">{{ say }}</p>
  </div>
</template>

<style scoped>
.we { display: block; width: 870px; height: auto; margin: 0 auto; max-width: 100%; }
.we-cap { text-align: center; font-size: 20px; margin: 0.45rem 0 0; min-height: 1.5em; }
.fade { transition: opacity .3s ease; }
@media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
</style>
