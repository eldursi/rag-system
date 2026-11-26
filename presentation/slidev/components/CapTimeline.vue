<script setup lang="ts">
// Slide 17: when each cost control can act. The daily cap counts questions, so the next question
// over the cap gets HTTP 429 at once. AWS Budgets data comes "typically 8-12 hours after the
// previous update" (ADR-0007), so the budget cannot act on new spend before then.
// Same style as ArchDiagram. Sizes: viewBox 1600 shown at 900 px, so 30-unit text projects at
// 24.8 pt at 1920 px.
const X0 = 330
const PER_H = 100
const hx = (h: number) => X0 + h * PER_H
</script>

<template>
  <svg class="mini-vis" viewBox="0 0 1600 240" role="img" aria-label="Timeline from 0 to 12 hours. The daily cap returns HTTP 429 at once. The budget has no new data until 8 to 12 hours later." font-family="Inter, Helvetica, Arial, sans-serif">
    <rect x="0" y="0" width="1600" height="240" fill="#ffffff" />
    <!-- row labels -->
    <text x="24" y="80" style="font-size: 31px" font-weight="700" fill="#16191F">Daily cap</text>
    <text x="24" y="160" style="font-size: 31px" font-weight="700" fill="#16191F">Budget</text>

    <!-- daily cap: acts at once -->
    <rect :x="hx(0) - 5" y="44" width="10" height="50" fill="#1D8102" />
    <text :x="hx(0) + 24" y="80" style="font-size: 30px" font-weight="700" fill="#1D8102">✓ HTTP 429 at once, from the next question over the cap</text>

    <!-- budget: no data until 8 to 12 h -->
    <line :x1="hx(0)" :x2="hx(8)" y1="150" y2="150" stroke="#B45309" stroke-width="3" stroke-dasharray="10 6" />
    <text :x="hx(0) + 24" y="136" style="font-size: 30px" fill="#1E3A5F">spend goes on; the budget has no new data</text>
    <rect :x="hx(8)" y="122" :width="hx(12) - hx(8)" height="56" rx="6" fill="#FDF1E0" stroke="#B45309" stroke-width="2.5" />
    <text :x="(hx(8) + hx(12)) / 2" y="160" text-anchor="middle" style="font-size: 30px" font-weight="700" fill="#B45309">data arrives</text>

    <!-- time axis -->
    <line :x1="hx(0)" :x2="hx(12) + 40" y1="198" y2="198" stroke="#1E3A5F" stroke-width="2.5" />
    <polyline :points="`${hx(12) + 24},189 ${hx(12) + 40},198 ${hx(12) + 24},207`" fill="none" stroke="#1E3A5F" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
    <template v-for="h in [0, 4, 8, 12]" :key="h">
      <line :x1="hx(h)" :x2="hx(h)" y1="190" y2="206" stroke="#1E3A5F" stroke-width="2.5" />
      <text :x="hx(h)" y="236" text-anchor="middle" style="font-size: 30px" fill="#1E3A5F">{{ h }} h</text>
    </template>
  </svg>
</template>

<style scoped>
.mini-vis { display: block; width: 900px; height: auto; margin: 0 auto; border: 1px solid #d5dbdb; }
html.dark .mini-vis { border-color: #34404d; }
</style>
