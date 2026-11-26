<script setup lang="ts">
// The "model has never read our docs" slide: the same question asked to 3 assistants (the
// 3-persona opener of Ray Tsou, docs/research/rag-talk-visuals-2026-11-25.md, section 1.3).
// Left: a chat model on its own guesses. Middle: a search box returns links and no answer.
// Right: with RAG, the system searches our docs first, then the model answers and links to the page.
// It separates RAG from plain search as well as from a bare model. No analogy (owner, 2026-11-19).
// Style: the AWS style of ArchDiagram and MiniFlow (white background, thin navy boxes, open
// arrowheads, blue outline on the part in focus, the rest at 40%).
// Steps: 0 = all 3, 1 = left, 2 = middle, 3 = right in focus, 4 = all 3 again (the PDF shows the
// last step).
// Sizes: viewBox 1800 wide shown at 900 px (x 0.5); 33-unit text projects at 24.3 pt at 1920 px.
// The guess and the bare links carry a cross and the cited answer a tick, so red and green never
// carry the meaning alone. Secondary text is navy, not grey.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })
const sides = ['guess', 'links', 'rag']
const focus = computed(() => (props.step >= 1 && props.step <= 3 ? sides[props.step - 1] : ''))
const op = (side: string) => (focus.value === '' || focus.value === side ? 1 : 0.4)
const frame = (side: string) => (focus.value === side ? '#0972D3' : '#1E3A5F')
const PW = 580
const px = [10, 610, 1210]
const cx = (i: number) => px[i] + PW / 2
const NAVY = '#1E3A5F'

function head(x: number, y: number, dx: number, dy: number) {
  const L = 16
  const w = 10
  const bx = x - L * dx
  const by = y - L * dy
  return `${bx + w * dy},${by - w * dx} ${x},${y} ${bx - w * dy},${by + w * dx}`
}
</script>

<template>
  <svg class="rc" viewBox="0 0 1800 700" role="img" aria-label="The question 'Who owns incident response?' asked 3 ways. Left: a chat model on its own guesses the DevOps team, with no source. Middle: a search box returns 2 links and no answer. Right: with RAG, the system searches our docs first, then the model answers that the SRE team owns it and links to the Incident Response Runbook." font-family="Inter, Helvetica, Arial, sans-serif">
    <rect x="0" y="0" width="1800" height="700" fill="#ffffff" />

    <g v-for="(s, i) in sides" :key="s" :opacity="op(s)" class="fade">
      <rect :x="px[i]" y="10" :width="PW" height="680" rx="10" fill="#ffffff" :stroke="frame(s)" stroke-width="2.5" />
      <text :x="cx(i)" y="64" text-anchor="middle" style="font-size: 35px" font-weight="700" fill="#16191F">{{ ['A chat model alone', 'A search box', 'With RAG'][i] }}</text>
      <rect :x="px[i] + 24" y="92" :width="PW - 48" height="80" rx="40" fill="#ffffff" stroke="#1E3A5F" stroke-width="2.5" stroke-dasharray="9 6" />
      <text :x="cx(i)" y="144" text-anchor="middle" style="font-size: 33px" fill="#16191F">"Who owns incident response?"</text>
      <text :x="cx(i)" y="660" text-anchor="middle" style="font-size: 33px" :fill="NAVY">{{ ['It has never read our docs', 'You read the pages yourself', 'It answers and links the page'][i] }}</text>
    </g>

    <!-- left: the model on its own -->
    <g :opacity="op('guess')" class="fade">
      <line :x1="cx(0)" y1="178" :x2="cx(0)" y2="232" :stroke="NAVY" stroke-width="3" />
      <polyline :points="head(cx(0), 232, 0, 1)" fill="none" :stroke="NAVY" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <rect :x="cx(0) - 180" y="240" width="360" height="110" rx="8" fill="#ffffff" stroke="#1E3A5F" stroke-width="2.5" />
      <text :x="cx(0)" y="288" text-anchor="middle" style="font-size: 34px" font-weight="700" fill="#16191F">Language model</text>
      <text :x="cx(0)" y="330" text-anchor="middle" style="font-size: 33px" :fill="NAVY">from memory</text>
      <line :x1="cx(0)" y1="356" :x2="cx(0)" y2="412" :stroke="NAVY" stroke-width="3" />
      <polyline :points="head(cx(0), 412, 0, 1)" fill="none" :stroke="NAVY" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <rect :x="px[0] + 24" y="420" :width="PW - 48" height="160" rx="8" fill="#ffffff" stroke="#D13212" stroke-width="3" stroke-dasharray="10 6" />
      <text :x="cx(0)" y="482" text-anchor="middle" style="font-size: 34px" font-weight="700" fill="#16191F">"The DevOps team owns it."</text>
      <text :x="cx(0)" y="540" text-anchor="middle" style="font-size: 33px" font-weight="700" fill="#D13212">✕ no source: a guess</text>
    </g>

    <!-- middle: a search box, links only -->
    <g :opacity="op('links')" class="fade">
      <line :x1="cx(1)" y1="178" :x2="cx(1)" y2="232" :stroke="NAVY" stroke-width="3" />
      <polyline :points="head(cx(1), 232, 0, 1)" fill="none" :stroke="NAVY" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <rect :x="cx(1) - 180" y="240" width="360" height="110" rx="8" fill="#ffffff" stroke="#1E3A5F" stroke-width="2.5" />
      <text :x="cx(1)" y="288" text-anchor="middle" style="font-size: 34px" font-weight="700" fill="#16191F">Search</text>
      <text :x="cx(1)" y="330" text-anchor="middle" style="font-size: 33px" :fill="NAVY">matching pages</text>
      <line :x1="cx(1)" y1="356" :x2="cx(1)" y2="412" :stroke="NAVY" stroke-width="3" />
      <polyline :points="head(cx(1), 412, 0, 1)" fill="none" :stroke="NAVY" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <rect :x="px[1] + 24" y="420" :width="PW - 48" height="160" rx="8" fill="#ffffff" stroke="#B45309" stroke-width="3" stroke-dasharray="10 6" />
      <text :x="px[1] + 50" y="466" style="font-size: 33px" fill="#0972D3" text-decoration="underline">Incident Response Runbook</text>
      <text :x="px[1] + 50" y="510" style="font-size: 33px" fill="#0972D3" text-decoration="underline">… Runbook (LEGACY)</text>
      <text :x="px[1] + 50" y="560" style="font-size: 33px" font-weight="700" fill="#B45309">✕ links only, no answer</text>
    </g>

    <!-- right: with RAG -->
    <g :opacity="op('rag')" class="fade">
      <path :d="`M${px[2] + 160},178 L${px[2] + 160},232`" fill="none" :stroke="NAVY" stroke-width="3" />
      <polyline :points="head(px[2] + 160, 232, 0, 1)" fill="none" :stroke="NAVY" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <rect :x="px[2] + 24" y="240" width="250" height="110" rx="8" fill="#ffffff" stroke="#1E3A5F" stroke-width="2.5" />
      <text :x="px[2] + 149" y="288" text-anchor="middle" style="font-size: 34px" font-weight="700" fill="#16191F">Our docs</text>
      <text :x="px[2] + 149" y="330" text-anchor="middle" style="font-size: 33px" :fill="NAVY">search first</text>
      <line :x1="px[2] + 280" y1="295" :x2="px[2] + 300" y2="295" :stroke="NAVY" stroke-width="3" />
      <polyline :points="head(px[2] + 300, 295, 1, 0)" fill="none" :stroke="NAVY" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <rect :x="px[2] + 306" y="240" width="250" height="110" rx="8" fill="#ffffff" stroke="#1E3A5F" stroke-width="2.5" />
      <text :x="px[2] + 431" y="288" text-anchor="middle" style="font-size: 34px" font-weight="700" fill="#16191F">Model</text>
      <text :x="px[2] + 431" y="330" text-anchor="middle" style="font-size: 33px" :fill="NAVY">answers</text>
      <path :d="`M${px[2] + 431},356 L${px[2] + 431},384 L${cx(2)},384 L${cx(2)},412`" fill="none" :stroke="NAVY" stroke-width="3" stroke-linejoin="round" />
      <polyline :points="head(cx(2), 412, 0, 1)" fill="none" :stroke="NAVY" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <rect :x="px[2] + 24" y="420" :width="PW - 48" height="160" rx="8" fill="#ffffff" stroke="#1D8102" stroke-width="3" />
      <text :x="cx(2)" y="482" text-anchor="middle" style="font-size: 34px" font-weight="700" fill="#16191F">"The SRE team owns it. [1]"</text>
      <text :x="cx(2)" y="540" text-anchor="middle" style="font-size: 33px" font-weight="700" fill="#1D8102"><tspan>✓ </tspan><tspan text-decoration="underline">Incident Response Runbook</tspan></text>
    </g>
  </svg>
</template>

<style scoped>
.rc { display: block; width: 900px; height: auto; margin: 0 auto; max-width: 100%; }
.fade { transition: opacity .3s ease; }
@media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
</style>
