<script setup lang="ts">
// The worked-example slide: 1 real question followed from start to finish, on the seed corpus.
// The question and the answer text are the live check of 2026-11-18
// (docs/archive/verification-2026-11-18.md, check 2.2). The chunk text is quoted from
// sample-corpus/runbooks/incident-response.md and incident-response-legacy.md; the legacy page has
// deprecated: true in its metadata, so the retrieval filter drops it (D-25, ADR-0010).
// The order follows LangChain's running question and MongoDB's worked example
// (docs/research/rag-intro-explainers-2026-11-19.md, section 3, point 5).
// 7 steps in 2 rows. Row 1, search: question, 1024 numbers (Titan Text Embeddings V2, D-106),
// the 12 closest chunks (D-106). Row 2, answer: what the model gets, the draft, the grounding
// check (0.7, D-49), the answer with its link. On 2026-11-18 steps 2 to 5 were 1 Bedrock call
// (RetrieveAndGenerate). Since D-180 (2026-11-26) steps 2 and 3 are our hybrid search (1 Titan V2
// embedding, 1 S3 Vectors QueryVectors) and steps 4 and 5 are 1 Converse call; the grounding check and
// the answerability judge are 2 more (src/modules/answering/answer-policy.ts, src/compose.ts:250-256).
// "Best", not "closest": the hybrid search fuses the vector and the keyword rankings (D-180).
// Style: the same boxes, arrows, black numbered circles and focus rule as ArchDiagram.
// Box 2 shows the first 2 numbers of the real Titan V2 output for the question (read 2026-11-26).
// Variant "refusal" (the slide after "No supporting passage, no answer", owner 2026-11-26) is the
// mirror image: the live-demo question that the 11 sample pages cannot answer, as dev really handled
// it. Record: /rag/audit-retrieval, 2026-11-26T00:39:55.055Z, traceId bbf0bf50-1fae-458f-b611-3fdbbe22525e:
// outcome refused, trace [{step 0, type no-evidence}], citedUris [], retrievalTrace [], latencyMs 1901.
// no-evidence = the reply cites no retrieved reference (D-108, s3-vectors-retrieval.ts toDraft), so
// AnswerPolicy.finalise refuses before ApplyGuardrail: there is no grounding score to show.
// No sample page mentions Wi-Fi, Lisbon or guests (grep of sample-corpus/, 2026-11-26).
// Alarm: ObservabilityRefusalRateAlarm (docs/RUNBOOK.md), 50 % or more refused over 1 hour, at least 5 questions.
// Steps: 0 = whole, 1 to 7 = 1 box in focus, 8 = whole again (the PDF shows the last step).
// Sizes: viewBox 1800 wide shown at 900 px (x 0.5); 33-unit text projects at 24 pt at 1920 px.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ step?: number, variant?: 'answer' | 'refusal' }>(), { step: 0, variant: 'answer' })

type Line = { t: string, b?: boolean, c?: string, mono?: boolean, u?: boolean }
type Box = { x: number, y: number, w: number, h: number, title: string, lines: Line[], dashed?: boolean, base?: string }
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
  { x: 10, y: Y1, w: 520, h: H1, title: 'Question', dashed: true, lines: [{ t: '"What is the incident' }, { t: 'response process and' }, { t: 'who owns it?"' }] },
  { x: 600, y: Y1, w: 470, h: H1, title: '1024 numbers', lines: [{ t: 'Titan Text' }, { t: 'Embeddings V2' }, { t: '[-0.072, 0.027, …]', mono: true, c: NAVY }, { t: 'the first 2 of 1024', c: NAVY }] },
  { x: 1140, y: Y1, w: 650, h: H1, title: '12 best chunks', lines: [] },
  { x: x2(0), y: Y2, w: W2, h: H2, title: 'Model gets', lines: [{ t: 'Haiku 4.5 reads' }, { t: 'the question,' }, { t: 'the passages and' }, { t: 'the rule: cite them' }] },
  { x: x2(1), y: Y2, w: W2, h: H2, title: 'Draft', lines: [{ t: '"… The incident' }, { t: 'response process' }, { t: 'is owned by the' }, { t: 'SRE team." [1]' }] },
  { x: x2(2), y: Y2, w: W2, h: H2, title: 'Grounding', lines: [{ t: 'score 0.7 or more:' }, { t: 'pass', b: true, c: GREEN }, { t: 'below 0.7:' }, { t: 'the refusal', b: true, c: AMBER }] },
  { x: x2(3), y: Y2, w: W2, h: H2, title: 'Answer', base: GREEN, lines: [{ t: 'The SRE team' }, { t: 'owns it.' }, { t: '[1] Incident', b: true, c: GREEN, u: true }, { t: 'Response Runbook', b: true, c: GREEN, u: true }] },
]
// The chunks inside box 3: 2 from the current runbook, 1 from the deprecated old page.
const answerChunks: Chunk[] = [
  { y: Y1 + 78, h: 58, lines: ['Escalation path: on-call, IC'], drop: false },
  { y: Y1 + 146, h: 58, lines: ['Owner: SRE, SEV1 to SEV3'], drop: false },
  { y: Y1 + 214, h: 104, lines: ['✕ Old runbook: another team', 'deprecated, so dropped'], drop: true },
]

// The refusal variant: the same grid; row 1 is question, search, draft.
const refusalBoxes: Box[] = [
  { x: 10, y: Y1, w: 520, h: H1, title: 'Question', dashed: true, lines: [{ t: '"What is the office' }, { t: 'Wi-Fi password policy' }, { t: 'for guests at the' }, { t: 'Lisbon site?"' }] },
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

const op = (i: number) => (props.step === 0 || props.step >= 8 || props.step === i + 1 ? 1 : 0.4)
const stroke = (i: number) => (props.step === i + 1 ? '#0972D3' : boxes[i].base ?? '#1E3A5F')
const answerSay = [
  'The live question of 2026-11-18, on the seed pages',
  'The question, as an employee typed it',
  'Titan Text Embeddings V2 turns the question into 1024 numbers',
  'The search finds the 12 best chunks; the deprecated old page is dropped',
  'Haiku 4.5 gets the question, the passages and the rule: use only these, cite them',
  'The model writes a draft that cites passage [1]',
  'The grounding check: 0.7 or more passes; below 0.7 the user gets the refusal',
  'The answer goes back with a link to the runbook',
  'Steps 2 and 3: our search in S3 Vectors. Steps 4 and 5: 1 Bedrock call. 2 more check the answer: grounding and a judge.',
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
    <svg class="we" viewBox="0 0 1800 690" role="img" :aria-label="aria" font-family="Inter, Helvetica, Arial, sans-serif">
      <rect x="0" y="0" width="1800" height="690" fill="#ffffff" />

      <g v-for="(ar, k) in arrows" :key="`a${k}`" :opacity="Math.min(op(ar.to - 1), op(ar.to))" class="fade">
        <path :d="ar.d" fill="none" stroke="#0972D3" stroke-width="3" stroke-linejoin="round" />
        <polyline :points="ar.h" fill="none" stroke="#0972D3" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      </g>

      <g v-for="(b, i) in boxes" :key="`b${i}`" :opacity="op(i)" class="fade">
        <rect :x="b.x" :y="b.y" :width="b.w" :height="b.h" rx="8" fill="#ffffff" :stroke="stroke(i)" :stroke-width="b.base ? 3 : 2.5" :stroke-dasharray="b.dashed ? '9 6' : undefined" />
        <circle :cx="b.x + 34" :cy="b.y + 40" r="24" fill="#232F3E" />
        <text :x="b.x + 34" :y="b.y + 52" text-anchor="middle" style="font-size: 33px" font-weight="700" fill="#ffffff">{{ i + 1 }}</text>
        <text :x="b.x + 70" :y="b.y + 53" style="font-size: 36px" font-weight="700" fill="#16191F">{{ b.title }}</text>
        <text v-for="(l, k) in b.lines" :key="k" :x="b.x + 24" :y="b.y + 106 + k * 45" :style="{ fontSize: '34px' }" :font-weight="l.b ? 700 : 400" :font-family="l.mono ? 'Menlo, monospace' : undefined" :text-decoration="l.u ? 'underline' : undefined" :fill="l.c ?? '#16191F'">{{ l.t }}</text>
      </g>

      <!-- the chunks inside the search box -->
      <g :opacity="op(boxes.indexOf(chunkBox))" class="fade">
        <g v-for="(c, k) in chunks" :key="`c${k}`">
          <rect :x="chunkBox.x + 20" :y="c.y" :width="chunkBox.w - 40" :height="c.h" rx="6" fill="#ffffff" :stroke="c.drop ? AMBER : '#1E3A5F'" :stroke-width="c.drop ? 2.5 : 2" :stroke-dasharray="c.drop ? '9 6' : undefined" />
          <text v-for="(t, j) in c.lines" :key="j" :x="chunkBox.x + 40" :y="c.y + 40 + j * 44" style="font-size: 34px" :font-weight="c.drop && j === 0 ? 700 : 400" :fill="c.drop ? AMBER : '#16191F'">{{ t }}</text>
        </g>
      </g>
    </svg>
    <p class="we-cap">{{ say }}</p>
  </div>
</template>

<style scoped>
.we { display: block; width: 900px; height: auto; margin: 0 auto; max-width: 100%; }
.we-cap { text-align: center; font-size: 20px; margin: 0.45rem 0 0; min-height: 1.5em; }
.fade { transition: opacity .3s ease; }
@media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
</style>
