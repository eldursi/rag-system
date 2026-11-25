<script setup lang="ts">
// Slide 5: chunks, embeddings and similarity search as points on a map.
// Left: 1 seed page (sample-corpus/runbooks/incident-response.md) cut into chunks.
// Right: every chunk is a point; similar meaning sits close together. The question becomes a
// point too, and the nearest points are the passages the model gets.
// The map idea comes from the Google Machine Learning Crash Course (food on axes), see
// docs/research/rag-intro-explainers-2026-11-19.md, section 1.8. The positions are drawn by
// hand to teach the idea; they are not computed. A real vector has 1024 numbers, not 2 (D-106).
// Steps: 0 = page, chunks and points; 1 = the question point appears; 2 = lines to the nearest.
// Sizes: viewBox 1800 wide shown at 900 px; 26-unit text projects at about 25 px at 1920 px.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })

type Pt = { x: number, y: number, label: string, side: 'l' | 'r', near?: boolean }
const pts: Pt[] = [
  { x: 1140, y: 290, label: 'Escalation path', side: 'l', near: true },
  { x: 1350, y: 260, label: 'Severity levels', side: 'r', near: true },
  { x: 1345, y: 425, label: 'Declaring an incident', side: 'r', near: true },
  { x: 1150, y: 430, label: 'Legacy runbook', side: 'l', near: true },
  { x: 800, y: 150, label: 'Data tiers', side: 'r' },
  { x: 860, y: 215, label: 'Log retention', side: 'r' },
  { x: 780, y: 560, label: 'Day one', side: 'r' },
  { x: 850, y: 625, label: 'Local setup', side: 'r' },
  { x: 1500, y: 560, label: 'Rollback', side: 'r' },
  { x: 1440, y: 625, label: 'Deploy windows', side: 'r' },
]
const Q = { x: 1245, y: 340 }
const say = computed(() => [
  'Chunks from GitLab and Confluence share 1 map; similar meaning sits close together',
  'Your question becomes a point on the same map',
  'The nearest points are the passages the model gets (we take 12)',
][Math.min(props.step, 2)])
const bands = ['Severity levels', 'Escalation path', 'Declaring an incident']
</script>

<template>
  <div class="em-wrap">
    <svg class="em" viewBox="0 0 1800 700" role="img" aria-label="A page cut into 3 chunks; each chunk is a point on a map; points about incidents sit together, apart from points about onboarding, data and deploys; the question lands among the incident points." font-family="Inter, Helvetica, Arial, sans-serif">
      <rect x="0" y="0" width="1800" height="700" fill="#ffffff" />

      <!-- left: 1 page cut into chunks -->
      <text x="240" y="62" text-anchor="middle" style="font-size: 30px" font-weight="700" fill="#16191F">Each page is cut into chunks</text>
      <rect x="50" y="90" width="380" height="560" rx="6" fill="#ffffff" stroke="#545B64" stroke-width="3" />
      <text x="240" y="134" text-anchor="middle" style="font-size: 26px" font-weight="700" fill="#16191F">Incident Response Runbook</text>
      <g v-for="(b, k) in bands" :key="k">
        <rect x="74" :y="160 + k * 160" width="332" height="136" rx="4" fill="#ffffff" stroke="#879196" stroke-width="2.5" stroke-dasharray="9 6" />
        <text x="240" :y="222 + k * 160" text-anchor="middle" style="font-size: 26px" font-weight="600" fill="#16191F">{{ b }}</text>
        <text x="240" :y="258 + k * 160" text-anchor="middle" style="font-size: 26px" fill="#414D5C">chunk {{ k + 1 }}</text>
      </g>

      <!-- the embedding model turns each chunk into a point -->
      <line x1="446" y1="370" x2="606" y2="370" stroke="#414D5C" stroke-width="3" />
      <polyline points="590,360 606,370 590,380" fill="none" stroke="#414D5C" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <text x="526" y="346" text-anchor="middle" style="font-size: 26px" fill="#414D5C">embed</text>

      <!-- right: the map -->
      <rect x="630" y="20" width="1150" height="660" rx="6" fill="#ffffff" stroke="#879196" stroke-width="2.5" />
      <g stroke="#EAEDED" stroke-width="2">
        <line v-for="k in 5" :key="`v${k}`" :x1="630 + k * 192" :x2="630 + k * 192" y1="22" y2="678" />
        <line v-for="k in 3" :key="`h${k}`" x1="632" x2="1778" :y1="20 + k * 165" :y2="20 + k * 165" />
      </g>

      <g v-if="step >= 2">
        <line v-for="(p, k) in pts.filter(p => p.near)" :key="`l${k}`" :x1="Q.x" :y1="Q.y" :x2="p.x" :y2="p.y" stroke="#0972D3" stroke-width="3" stroke-dasharray="10 7" />
      </g>

      <g v-for="(p, k) in pts" :key="k">
        <circle :cx="p.x" :cy="p.y" r="12" :fill="step >= 2 && p.near ? '#0972D3' : '#545B64'" />
        <text :x="p.side === 'r' ? p.x + 22 : p.x - 22" :y="p.y + 9" :text-anchor="p.side === 'r' ? 'start' : 'end'" style="font-size: 26px" fill="#16191F">{{ p.label }}</text>
      </g>

      <g v-if="step >= 1">
        <polygon :points="`${Q.x},${Q.y - 20} ${Q.x + 20},${Q.y} ${Q.x},${Q.y + 20} ${Q.x - 20},${Q.y}`" fill="#0972D3" />
        <text :x="Q.x + 34" :y="Q.y + 9" text-anchor="start" style="font-size: 26px" font-weight="700" fill="#0972D3" stroke="#ffffff" stroke-width="8" paint-order="stroke">your question</text>
      </g>
    </svg>
    <p class="em-cap">{{ say }}</p>
  </div>
</template>

<style scoped>
.em { display: block; width: 880px; height: auto; margin: 0 auto; max-width: 100%; }
.em-cap { text-align: center; font-size: 20px; margin: 0.55rem 0 0; min-height: 1.6em; }
</style>
