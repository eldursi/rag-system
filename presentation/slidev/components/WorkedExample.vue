<script setup lang="ts">
// Slide 6: 1 real question followed from start to finish, on the seed corpus.
// The question and the answer text are the live check of 2026-11-18
// (docs/verification-2026-11-18.md, check 2.2). The chunk text is quoted from
// sample-corpus/runbooks/incident-response.md and incident-response-legacy.md; the legacy page has
// deprecated: true in its metadata, so the retrieval filter drops it (D-25, ADR-0010).
// The order follows LangChain's running question and MongoDB's worked example
// (docs/research/rag-intro-explainers-2026-11-19.md, section 3, point 5).
// Style: the same boxes, arrows, black numbered circles and focus rule as ArchDiagram.
// Steps: 0 = whole, 1 to 4 = 1 column in focus, 5 = whole again (the PDF shows the last step).
// Sizes: viewBox 1800 wide shown at 900 px; 26-unit text projects at about 25 px at 1920 px.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })
const W = 400
const GAP = 66
const x = (i: number) => 5 + i * (W + GAP)
const Y = 70
const H = 560
const op = (i: number) => (props.step === 0 || props.step >= 5 || props.step === i + 1 ? 1 : 0.4)
const stroke = (i: number, base: string) => (props.step === i + 1 ? '#0972D3' : base)
const titles = ['Question', 'Closest chunks', 'What the model gets', 'Answer']
const say = computed(() => [
  'The live question of 2026-11-18, on the seed pages',
  'The question, as an employee typed it',
  'Search by meaning; an old page, marked deprecated, is dropped',
  'The question, the numbered passages and the rule: use only these, cite them',
  'The answer cites the page it used',
  'All of this is 1 call to Amazon Bedrock, the AWS service that runs the model',
][Math.min(props.step, 5)])

function head(xt: number, yt: number) {
  return `${xt - 16},${yt - 10} ${xt},${yt} ${xt - 16},${yt + 10}`
}
</script>

<template>
  <div class="we-wrap">
    <svg class="we" viewBox="0 0 1810 650" role="img" aria-label="The question 'What is the incident response process and who owns it?' finds 3 close chunks; the legacy chunk is dropped because the page is deprecated; the model gets the question, the passages and the rule; the answer says the SRE team owns it and cites the Incident Response Runbook." font-family="Inter, Helvetica, Arial, sans-serif">
      <rect x="0" y="0" width="1810" height="650" fill="#ffffff" />

      <g v-for="(t, i) in titles" :key="`t${i}`" :opacity="op(i)" class="fade">
        <text :x="x(i) + W / 2" :y="Y - 24" text-anchor="middle" style="font-size: 30px" font-weight="700" fill="#16191F">{{ t }}</text>
      </g>

      <!-- 1: the question -->
      <g :opacity="op(0)" class="fade">
        <rect :x="x(0)" :y="Y" :width="W" :height="H" rx="8" fill="#ffffff" :stroke="stroke(0, '#879196')" stroke-width="2.5" stroke-dasharray="9 6" />
        <text :x="x(0) + 28" :y="Y + 230" style="font-size: 30px" font-weight="600" fill="#16191F">
          <tspan :x="x(0) + 28" dy="0">"What is the incident</tspan>
          <tspan :x="x(0) + 28" dy="42">response process</tspan>
          <tspan :x="x(0) + 28" dy="42">and who owns it?"</tspan>
        </text>
      </g>

      <!-- 2: the closest chunks, 3 of the 12 shown -->
      <g :opacity="op(1)" class="fade">
        <rect :x="x(1)" :y="Y" :width="W" :height="H" rx="8" fill="#ffffff" :stroke="stroke(1, '#879196')" stroke-width="2.5" />
        <g>
          <rect :x="x(1) + 20" :y="Y + 22" :width="W - 40" height="160" rx="6" fill="#ffffff" stroke="#879196" stroke-width="2" />
          <text :x="x(1) + 38" :y="Y + 62" style="font-size: 26px" font-weight="700" fill="#16191F">Escalation path</text>
          <text :x="x(1) + 38" :y="Y + 98" style="font-size: 26px" fill="#16191F">On-call engineer, team</text>
          <text :x="x(1) + 38" :y="Y + 132" style="font-size: 26px" fill="#16191F">lead, incident commander</text>
          <text :x="x(1) + 38" :y="Y + 166" style="font-size: 24px" fill="#414D5C">current runbook</text>
        </g>
        <g>
          <rect :x="x(1) + 20" :y="Y + 200" :width="W - 40" height="160" rx="6" fill="#ffffff" stroke="#879196" stroke-width="2" />
          <text :x="x(1) + 38" :y="Y + 240" style="font-size: 26px" font-weight="700" fill="#16191F">Owner: SRE</text>
          <text :x="x(1) + 38" :y="Y + 276" style="font-size: 26px" fill="#16191F">Severity levels</text>
          <text :x="x(1) + 38" :y="Y + 310" style="font-size: 26px" fill="#16191F">SEV1 to SEV3</text>
          <text :x="x(1) + 38" :y="Y + 344" style="font-size: 24px" fill="#414D5C">current runbook</text>
        </g>
        <g>
          <rect :x="x(1) + 20" :y="Y + 378" :width="W - 40" height="160" rx="6" fill="#ffffff" stroke="#D13212" stroke-width="2.5" stroke-dasharray="9 6" />
          <text :x="x(1) + 38" :y="Y + 418" style="font-size: 26px" font-weight="700" fill="#879196">Legacy runbook</text>
          <text :x="x(1) + 38" :y="Y + 454" style="font-size: 26px" fill="#879196">"owned by the Platform</text>
          <text :x="x(1) + 38" :y="Y + 488" style="font-size: 26px" fill="#879196">Operations team"</text>
          <text :x="x(1) + 38" :y="Y + 522" style="font-size: 24px" font-weight="700" fill="#D13212">old page: dropped</text>
        </g>
      </g>

      <!-- 3: what the model gets -->
      <g :opacity="op(2)" class="fade">
        <rect :x="x(2)" :y="Y" :width="W" :height="H" rx="8" fill="#ffffff" :stroke="stroke(2, '#879196')" stroke-width="2.5" />
        <image href="/icons/model.svg" :x="x(2) + W / 2 - 36" :y="Y + 40" width="72" height="72" />
        <text :x="x(2) + W / 2" :y="Y + 150" text-anchor="middle" style="font-size: 26px" fill="#414D5C">the model: Claude Haiku 4.5</text>
        <text :x="x(2) + 32" :y="Y + 230" style="font-size: 28px" fill="#16191F">
          <tspan :x="x(2) + 32" dy="0">the question</tspan>
          <tspan :x="x(2) + 32" dy="52">+ passages [1], [2], …</tspan>
          <tspan :x="x(2) + 32" dy="52">+ the rule: use only</tspan>
          <tspan :x="x(2) + 32" dy="40">these passages and</tspan>
          <tspan :x="x(2) + 32" dy="40">cite them</tspan>
        </text>
      </g>

      <!-- 4: the answer -->
      <g :opacity="op(3)" class="fade">
        <rect :x="x(3)" :y="Y" :width="W" :height="H" rx="8" fill="#ffffff" :stroke="stroke(3, '#1D8102')" stroke-width="3" />
        <text :x="x(3) + 28" :y="Y + 60" style="font-size: 28px" fill="#16191F">
          <tspan :x="x(3) + 28" dy="0">"The incident response</tspan>
          <tspan :x="x(3) + 28" dy="40">process follows a</tspan>
          <tspan :x="x(3) + 28" dy="40">structured escalation</tspan>
          <tspan :x="x(3) + 28" dy="40">path. ... The incident</tspan>
          <tspan :x="x(3) + 28" dy="40">response process is</tspan>
          <tspan :x="x(3) + 28" dy="40">owned by the SRE</tspan>
          <tspan :x="x(3) + 28" dy="40">team." [1]</tspan>
        </text>
        <line :x1="x(3) + 28" :x2="x(3) + W - 28" :y1="Y + 400" :y2="Y + 400" stroke="#D5DBDB" stroke-width="2" />
        <text :x="x(3) + 28" :y="Y + 446" style="font-size: 26px" font-weight="700" fill="#1D8102">[1] Incident Response</text>
        <text :x="x(3) + 28" :y="Y + 480" style="font-size: 26px" font-weight="700" fill="#1D8102">Runbook</text>
      </g>

      <!-- arrows with numbered circles, as on the architecture diagram -->
      <g v-for="i in 3" :key="`a${i}`" :opacity="Math.min(op(i - 1), op(i))" class="fade">
        <line :x1="x(i - 1) + W + 6" :x2="x(i) - 6" :y1="Y + H / 2" :y2="Y + H / 2" stroke="#0972D3" stroke-width="3" />
        <polyline :points="head(x(i) - 6, Y + H / 2)" fill="none" stroke="#0972D3" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
        <circle :cx="x(i) - GAP / 2" :cy="Y + H / 2 - 40" r="22" fill="#232F3E" />
        <text :x="x(i) - GAP / 2" :y="Y + H / 2 - 30" text-anchor="middle" style="font-size: 28px" font-weight="700" fill="#ffffff">{{ i }}</text>
      </g>
    </svg>
    <p class="we-cap">{{ say }}</p>
  </div>
</template>

<style scoped>
.we { display: block; width: 900px; height: auto; margin: 0 auto; max-width: 100%; }
.we-cap { text-align: center; font-size: 20px; margin: 0.55rem 0 0; min-height: 1.6em; }
.fade { transition: opacity .3s ease; }
@media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
</style>
