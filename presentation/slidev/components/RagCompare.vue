<script setup lang="ts">
// The same question to 3 assistants: a model on its own, a search box, and RAG.
// Card style: soft rounded panels, a tinted icon tile per panel, and result cards with a caps header.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })
const sides = ['guess', 'links', 'rag']
const focus = computed(() => (props.step >= 1 && props.step <= 3 ? sides[props.step - 1] : ''))
const op = (side: string) => (focus.value === '' || focus.value === side ? 1 : 0.35)
const frame = (side: string) => (focus.value === side ? '#0972D3' : '#DCE6F2')
const PW = 560
const px = [20, 620, 1220]
const cx = (i: number) => px[i] + PW / 2
const NAVY = '#1E3A5F'
const EDGE = '#C9D8EA'
const titles = ['A chat model alone', 'A search box', 'With RAG']
const tiles = [{ tint: '#F1E9FB', ink: '#7B3FE4' }, { tint: '#E8F1FC', ink: '#0972D3' }, { tint: '#E6F4E4', ink: '#1D8102' }]
const results = [
  { edge: '#F3B9AC', ink: '#D13212', head: '✕  NO SOURCE' },
  { edge: '#F2D3AE', ink: '#B45309', head: '✕  LINKS ONLY' },
  { edge: '#B9DDB3', ink: '#1D8102', head: '✓  ANSWER AND LINK' },
]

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
    <defs>
      <filter id="rc-shadow" x="-10%" y="-10%" width="120%" height="130%">
        <feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#1E3A5F" flood-opacity="0.12" />
      </filter>
    </defs>

    <g v-for="(s, i) in sides" :key="s" :opacity="op(s)" class="fade">
      <rect :x="px[i]" y="10" :width="PW" height="680" rx="26" fill="#ffffff" :stroke="frame(s)" stroke-width="3" filter="url(#rc-shadow)" />
      <!-- header: icon tile and title -->
      <g :transform="`translate(${px[i] + 28}, 30)`">
        <rect width="64" height="64" rx="16" :fill="tiles[i].tint" />
        <image v-if="i === 0" href="/icons/model.svg" x="12" y="12" width="40" height="40" />
        <g v-else-if="i === 1" fill="none" :stroke="tiles[i].ink" stroke-linecap="round">
          <circle cx="29" cy="29" r="12" stroke-width="4" /><line x1="38" y1="38" x2="49" y2="49" stroke-width="5" />
        </g>
        <g v-else fill="none" :stroke="tiles[i].ink" stroke-width="3.5" stroke-linejoin="round">
          <path d="M18 10 h18 l9 9 v34 h-27 z" />
          <line x1="24" y1="28" x2="39" y2="28" /><line x1="24" y1="37" x2="39" y2="37" />
          <circle cx="46" cy="48" r="11" :fill="tiles[i].ink" stroke="none" />
          <text x="46" y="55" text-anchor="middle" style="font-size: 17px" font-weight="700" fill="#ffffff" stroke="none">1</text>
        </g>
      </g>
      <text :x="px[i] + 110" y="74" style="font-size: 35px" font-weight="700" fill="#16191F">{{ titles[i] }}</text>
      <!-- the question: a tinted pill -->
      <rect :x="px[i] + 22" y="112" :width="PW - 44" height="72" rx="36" fill="#E8F1FC" />
      <text :x="cx(i)" y="160" text-anchor="middle" style="font-size: 33px" font-weight="600" fill="#0B4F9C">"Who owns incident response?"</text>
      <text :x="cx(i)" y="660" text-anchor="middle" style="font-size: 33px" :fill="NAVY">{{ ['It has never read our docs', 'You read the pages yourself', 'It answers and links the page'][i] }}</text>
      <!-- result card: a caps header in the result colour -->
      <rect :x="px[i] + 22" y="410" :width="PW - 44" height="190" rx="20" fill="#ffffff" :stroke="results[i].edge" stroke-width="3" />
      <text :x="px[i] + 48" y="460" style="font-size: 30px; letter-spacing: 2px" font-weight="800" :fill="results[i].ink">{{ results[i].head }}</text>
    </g>

    <!-- left: the model on its own -->
    <g :opacity="op('guess')" class="fade">
      <line :x1="cx(0)" y1="190" :x2="cx(0)" y2="232" :stroke="NAVY" stroke-width="3" />
      <polyline :points="head(cx(0), 232, 0, 1)" fill="none" :stroke="NAVY" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <rect :x="cx(0) - 180" y="240" width="360" height="110" rx="18" fill="#ffffff" :stroke="EDGE" stroke-width="3" filter="url(#rc-shadow)" />
      <text :x="cx(0)" y="288" text-anchor="middle" style="font-size: 34px" font-weight="700" fill="#16191F">Language model</text>
      <text :x="cx(0)" y="330" text-anchor="middle" style="font-size: 33px" :fill="NAVY">from memory</text>
      <line :x1="cx(0)" y1="356" :x2="cx(0)" y2="402" :stroke="NAVY" stroke-width="3" />
      <polyline :points="head(cx(0), 402, 0, 1)" fill="none" :stroke="NAVY" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <text :x="px[0] + 48" y="520" style="font-size: 34px" font-weight="700" fill="#16191F">"The DevOps team owns it."</text>
      <text :x="px[0] + 48" y="570" style="font-size: 33px" :fill="NAVY">a guess</text>
    </g>

    <!-- middle: a search box, links only -->
    <g :opacity="op('links')" class="fade">
      <line :x1="cx(1)" y1="190" :x2="cx(1)" y2="232" :stroke="NAVY" stroke-width="3" />
      <polyline :points="head(cx(1), 232, 0, 1)" fill="none" :stroke="NAVY" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <rect :x="cx(1) - 180" y="240" width="360" height="110" rx="18" fill="#ffffff" :stroke="EDGE" stroke-width="3" filter="url(#rc-shadow)" />
      <text :x="cx(1)" y="288" text-anchor="middle" style="font-size: 34px" font-weight="700" fill="#16191F">Search</text>
      <text :x="cx(1)" y="330" text-anchor="middle" style="font-size: 33px" :fill="NAVY">matching pages</text>
      <line :x1="cx(1)" y1="356" :x2="cx(1)" y2="402" :stroke="NAVY" stroke-width="3" />
      <polyline :points="head(cx(1), 402, 0, 1)" fill="none" :stroke="NAVY" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <text :x="px[1] + 48" y="518" style="font-size: 33px" fill="#0972D3" text-decoration="underline">Incident Response Runbook</text>
      <text :x="px[1] + 48" y="566" style="font-size: 33px" fill="#0972D3" text-decoration="underline">… Runbook (LEGACY)</text>
    </g>

    <!-- right: with RAG -->
    <g :opacity="op('rag')" class="fade">
      <path :d="`M${px[2] + 149},190 L${px[2] + 149},232`" fill="none" :stroke="NAVY" stroke-width="3" />
      <polyline :points="head(px[2] + 149, 232, 0, 1)" fill="none" :stroke="NAVY" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <rect :x="px[2] + 22" y="240" width="244" height="110" rx="18" fill="#ffffff" :stroke="EDGE" stroke-width="3" filter="url(#rc-shadow)" />
      <text :x="px[2] + 144" y="288" text-anchor="middle" style="font-size: 34px" font-weight="700" fill="#16191F">Our docs</text>
      <text :x="px[2] + 144" y="330" text-anchor="middle" style="font-size: 33px" :fill="NAVY">search first</text>
      <line :x1="px[2] + 270" y1="295" :x2="px[2] + 290" y2="295" :stroke="NAVY" stroke-width="3" />
      <polyline :points="head(px[2] + 290, 295, 1, 0)" fill="none" :stroke="NAVY" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <rect :x="px[2] + 294" y="240" width="244" height="110" rx="18" fill="#ffffff" :stroke="EDGE" stroke-width="3" filter="url(#rc-shadow)" />
      <text :x="px[2] + 416" y="288" text-anchor="middle" style="font-size: 34px" font-weight="700" fill="#16191F">Model</text>
      <text :x="px[2] + 416" y="330" text-anchor="middle" style="font-size: 33px" :fill="NAVY">answers</text>
      <path :d="`M${px[2] + 416},356 L${px[2] + 416},378 L${cx(2)},378 L${cx(2)},402`" fill="none" :stroke="NAVY" stroke-width="3" stroke-linejoin="round" />
      <polyline :points="head(cx(2), 402, 0, 1)" fill="none" :stroke="NAVY" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <text :x="px[2] + 48" y="520" style="font-size: 34px" font-weight="700" fill="#16191F">"The SRE team owns it. [1]"</text>
      <text :x="px[2] + 48" y="570" style="font-size: 33px" font-weight="600" fill="#1D8102" text-decoration="underline">Incident Response Runbook</text>
    </g>
  </svg>
</template>

<style scoped>
.rc { display: block; width: 880px; height: auto; margin: 0 auto; max-width: 100%; }
.fade { transition: opacity .3s ease; }
@media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
</style>
