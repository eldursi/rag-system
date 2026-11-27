<script setup lang="ts">
// Chunks as points on a map: similar meaning sits close, the question lands near its chunks,
// and a keyword search misses the word the page does not use.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })

type Pt = { x: number, y: number, label: string, side: 'l' | 'r', near?: boolean, drop?: boolean }
const pts: Pt[] = [
  { x: 1170, y: 290, label: 'Escalation path', side: 'l', near: true },
  { x: 1380, y: 260, label: 'Severity levels', side: 'r', near: true },
  { x: 1375, y: 425, label: 'Declaring an incident', side: 'r', near: true },
  { x: 1180, y: 430, label: 'Legacy runbook', side: 'l', drop: true },
  { x: 830, y: 150, label: 'Data tiers', side: 'r' },
  { x: 890, y: 215, label: 'Log retention', side: 'r' },
  { x: 810, y: 560, label: 'Day one', side: 'r' },
  { x: 880, y: 625, label: 'Local setup', side: 'r' },
  { x: 1530, y: 560, label: 'Rollback', side: 'r' },
  { x: 1470, y: 625, label: 'Deploy windows', side: 'r' },
]
const Q = { x: 1275, y: 340 }
const say = computed(() => [
  'A real chunk of the runbook becomes 1024 numbers; the first 4 are shown',
  'Each chunk is a point on 1 map; similar meaning sits close together',
  'Your question, "Who owns the communications?", becomes a point too',
  'The nearest points are the passages the model gets (we take 12)',
  '',
][Math.min(props.step, 4)])
const chunk = ['On-call engineer →', 'team lead → incident', 'commander (IC) → VP', 'Engineering (SEV1', 'only). The IC owns']
const mapOp = computed(() => (props.step >= 1 ? 1 : 0))
</script>

<template>
  <div class="em-wrap">
    <svg class="em" viewBox="0 0 1800 700" role="img" aria-label="1 real chunk of the Incident Response Runbook, the escalation path, becomes 1024 numbers (the first 4 shown). Each chunk is a point on a map; points about incidents sit together, apart from points about onboarding, data and deploys. The question Who owns the communications? lands among the incident points. Keyword search misses it, because the page says comms, not communications; vector search finds it." font-family="Inter, Helvetica, Arial, sans-serif">
      <defs>
        <filter id="em-shadow" x="-10%" y="-10%" width="120%" height="130%">
          <feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#1E3A5F" flood-opacity="0.12" />
        </filter>
      </defs>
      <rect x="0" y="0" width="1800" height="700" rx="28" fill="#ffffff" />

      <!-- left: 1 real chunk and its numbers -->
      <text x="270" y="58" text-anchor="middle" style="font-size: 34px" font-weight="700" fill="#16191F">1 chunk of the runbook</text>
      <rect x="30" y="84" width="480" height="352" rx="22" fill="#ffffff" stroke="#C9D8EA" stroke-width="3" filter="url(#em-shadow)" />
      <g transform="translate(50, 98)">
        <rect width="48" height="48" rx="12" fill="#FDF1E3" />
        <g fill="none" stroke="#B45309" stroke-width="3" stroke-linejoin="round"><path d="M15 9 h13 l7 7 v23 h-20 z" /><line x1="20" y1="24" x2="30" y2="24" /><line x1="20" y1="31" x2="30" y2="31" /></g>
      </g>
      <text x="110" y="132" style="font-size: 33px" font-weight="700" fill="#16191F">Escalation path</text>
      <text v-for="(l, k) in chunk" :key="k" x="54" :y="172 + k * 40" style="font-size: 33px" fill="#16191F">{{ l }}</text>
      <text x="54" y="372" style="font-size: 33px" fill="#16191F"><tspan :fill="step >= 4 ? '#B45309' : '#16191F'" :font-weight="step >= 4 ? 700 : 400">comms</tspan>; engineers own</text>
      <text x="54" y="412" style="font-size: 33px" fill="#16191F">the fix. …</text>
      <line x1="270" y1="442" x2="270" y2="482" stroke="#1E3A5F" stroke-width="3" />
      <polyline points="260,466 270,482 280,466" fill="none" stroke="#1E3A5F" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <text x="292" y="472" style="font-size: 33px" fill="#1E3A5F">Titan V2</text>
      <rect x="30" y="490" width="480" height="170" rx="22" fill="#ffffff" stroke="#C9D8EA" stroke-width="3" filter="url(#em-shadow)" />
      <text x="54" y="538" style="font-size: 33px" font-family="Menlo, monospace" fill="#1E3A5F">[-0.021, 0.047,</text>
      <text x="54" y="580" style="font-size: 33px" font-family="Menlo, monospace" fill="#1E3A5F"> 0.030, 0.003, …]</text>
      <text x="54" y="630" style="font-size: 33px" fill="#16191F">of 1024 · <tspan font-weight="700" fill="#1E3A5F">Titan V2</tspan></text>

      <!-- the embedding model turns each chunk into a point -->
      <g :opacity="mapOp" class="fade">
      <line x1="518" y1="575" x2="644" y2="575" stroke="#1E3A5F" stroke-width="3" />
      <polyline points="628,565 644,575 628,585" fill="none" stroke="#1E3A5F" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      </g>

      <!-- right: the map -->
      <g :opacity="mapOp" class="fade">
      <rect x="660" y="20" width="1130" height="660" rx="26" fill="#ffffff" stroke="#DCE6F2" stroke-width="3" filter="url(#em-shadow)" />
      <!-- the incident chunks sit together: a soft blue area once the question lands -->
      <ellipse v-if="step >= 2" :cx="Q.x" :cy="Q.y" rx="300" ry="150" fill="#E8F1FC" class="fade" />
      <g stroke="#EAF1F9" stroke-width="2">
        <line v-for="k in 5" :key="`v${k}`" :x1="660 + k * 188" :x2="660 + k * 188" y1="22" y2="678" />
        <line v-for="k in 3" :key="`h${k}`" x1="662" x2="1788" :y1="20 + k * 165" :y2="20 + k * 165" />
      </g>

      <g v-if="step >= 3">
        <line v-for="(p, k) in pts.filter(p => p.near)" :key="`l${k}`" :x1="Q.x" :y1="Q.y" :x2="p.x" :y2="p.y" stroke="#0972D3" stroke-width="3" stroke-dasharray="10 7" />
      </g>

      <g v-for="(p, k) in pts" :key="k">
        <circle v-if="!p.drop" :cx="p.x" :cy="p.y" r="13" :fill="step >= 3 && p.near ? '#0972D3' : '#1E3A5F'" />
        <path v-else :d="`M${p.x - 13},${p.y - 13} L${p.x + 13},${p.y + 13} M${p.x + 13},${p.y - 13} L${p.x - 13},${p.y + 13}`" stroke="#B45309" stroke-width="5" stroke-linecap="round" />
        <text :x="p.side === 'r' ? p.x + 22 : p.x - 22" :y="p.y + 11" :text-anchor="p.side === 'r' ? 'start' : 'end'" style="font-size: 33px" :font-weight="p.drop ? 700 : 400" :fill="p.drop ? '#B45309' : '#16191F'" stroke="#ffffff" :stroke-width="step >= 2 && (p.near || p.drop) ? 0 : 6" paint-order="stroke">{{ p.label }}</text>
        <text v-if="p.drop" :x="p.x - 22" :y="p.y + 51" text-anchor="end" style="font-size: 33px" fill="#B45309" stroke="#ffffff" :stroke-width="step >= 2 ? 0 : 6" paint-order="stroke">deprecated, dropped</text>
      </g>

      <g v-if="step >= 2">
        <polygon :points="`${Q.x},${Q.y - 20} ${Q.x + 20},${Q.y} ${Q.x},${Q.y + 20} ${Q.x - 20},${Q.y}`" fill="#0972D3" />
        <text :x="Q.x + 34" :y="Q.y + 9" text-anchor="start" style="font-size: 34px" font-weight="700" fill="#0972D3">your question</text>
      </g>
      </g>
    </svg>
    <p v-if="step < 4" class="em-cap">{{ say }}</p>
    <div v-else class="em-kw">
      <div class="miss"><b>✕ Keyword search</b><span>"communications" is not on the page, so it misses.</span></div>
      <div class="hit"><b>✓ Vector search</b><span>"comms" means the same, so it finds the chunk.</span></div>
    </div>
  </div>
</template>

<style scoped>
.em { display: block; width: 900px; height: auto; margin: 0 auto; max-width: 100%; }
.em-cap { text-align: center; font-size: 20px; margin: 0.55rem 0 0; min-height: 1.6em; }
.em-kw { margin: 0.5rem auto 0; width: 900px; max-width: 100%; display: grid; grid-template-columns: 1fr 1fr; gap: 0.7rem; }
.em-kw div { background: #ffffff; border-radius: 12px; padding: 0.4rem 0.8rem; display: grid; gap: 0.1rem;
  box-shadow: 0 2px 6px rgba(30, 58, 95, 0.10); }
.em-kw b { font-size: 17px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; }
.em-kw span { font-size: 18px; line-height: 1.3; color: #1E3A5F; }
.em-kw .miss { border: 2px solid #F2D3AE; }
.em-kw .miss b { color: #B45309; }
.em-kw .hit { border: 2px solid #B9DDB3; }
.em-kw .hit b { color: #1D8102; }
.fade { transition: opacity .3s ease; }
@media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
</style>
