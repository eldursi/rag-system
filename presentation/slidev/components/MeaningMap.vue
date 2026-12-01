<script setup lang="ts">
// A hand-drawn 2D picture of the vector index for steps 4 to 6 of "How RAG works". Positions are
// illustrative, not real coordinates (the real vectors have 1,024 numbers). `question` adds the
// question as a star; `nearest` draws lines to the nearest passages and marks the deprecated one.
defineProps<{ question?: boolean, nearest?: boolean }>()

const incidents = [[150, 95], [178, 82], [168, 122], [205, 108], [132, 128], [196, 140]]
const deploys = [[400, 70], [430, 88], [415, 112], [450, 66], [380, 100]]
const onboarding = [[300, 215], [330, 232], [282, 245], [318, 262], [350, 205]]
const star = [235, 150]
const legacy = [250, 118]
</script>

<template>
  <svg viewBox="0 0 520 300" role="img" font-family="Inter, Helvetica, Arial, sans-serif"
    :aria-label="`Passages drawn as points. Incident passages sit together, apart from deploy and onboarding passages.${question ? ' The question lands next to the incident passages.' : ''}${nearest ? ' Lines join it to the nearest passages; the deprecated old runbook is crossed out.' : ''}`">
    <rect x="1" y="1" width="518" height="298" rx="10" fill="var(--card)" stroke="var(--text)" stroke-width="2.5" />
    <text x="14" y="26" style="font-size: 17px" font-weight="800" fill="var(--muted)">MEANING, DRAWN IN 2D</text>
    <g v-if="nearest" stroke="#0972D3" stroke-width="2.5">
      <line v-for="(p, k) in incidents.slice(2, 6)" :key="k" :x1="star[0]" :y1="star[1]" :x2="p[0]" :y2="p[1]" />
    </g>
    <circle v-for="(p, k) in incidents" :key="`i${k}`" :cx="p[0]" :cy="p[1]" r="9" fill="#7C3AED" stroke="#16191F" stroke-width="2" />
    <circle v-for="(p, k) in deploys" :key="`d${k}`" :cx="p[0]" :cy="p[1]" r="9" fill="#0D9488" stroke="#16191F" stroke-width="2" />
    <circle v-for="(p, k) in onboarding" :key="`o${k}`" :cx="p[0]" :cy="p[1]" r="9" fill="#EA580C" stroke="#16191F" stroke-width="2" />
    <g v-if="question">
      <circle :cx="legacy[0]" :cy="legacy[1]" r="9" fill="#7C3AED" stroke="#16191F" stroke-width="2" />
      <polygon :points="`${star[0]},${star[1] - 16} ${star[0] + 5},${star[1] - 5} ${star[0] + 16},${star[1] - 5} ${star[0] + 7},${star[1] + 3} ${star[0] + 10},${star[1] + 15} ${star[0]},${star[1] + 8} ${star[0] - 10},${star[1] + 15} ${star[0] - 7},${star[1] + 3} ${star[0] - 16},${star[1] - 5} ${star[0] - 5},${star[1] - 5}`" fill="#F59E0B" stroke="#16191F" stroke-width="2" />
    </g>
    <g v-if="nearest" stroke="#D13212" stroke-width="3.5">
      <line :x1="legacy[0] - 11" :y1="legacy[1] - 11" :x2="legacy[0] + 11" :y2="legacy[1] + 11" />
      <line :x1="legacy[0] + 11" :y1="legacy[1] - 11" :x2="legacy[0] - 11" :y2="legacy[1] + 11" />
    </g>
    <text x="110" y="182" style="font-size: 19px" font-weight="800" fill="#7C3AED">INCIDENTS</text>
    <text x="378" y="148" style="font-size: 19px" font-weight="800" fill="#0D9488">DEPLOYS</text>
    <text x="270" y="290" style="font-size: 19px" font-weight="800" fill="#C2410C">ONBOARDING</text>
  </svg>
</template>
