<script setup lang="ts">
// Backup slide 32: today every question takes 1 pass (search, answer, grounding check); an agent
// loop plans, searches, judges and searches again, so its steps and cost vary per question
// (D-142 as amended by D-148). The loop is not built: dashed amber, as for the other rejected options.
// Same style as ArchDiagram. Sizes: viewBox 1600 shown at 900 px, so 30-unit text projects at
// 24.8 pt at 1920 px.
const head = (x: number, y: number, dir: 'r' | 'u' = 'r') => (dir === 'r'
  ? `${x - 16},${y - 9} ${x},${y} ${x - 16},${y + 9}`
  : `${x - 9},${y + 16} ${x},${y} ${x + 9},${y + 16}`)
const pass = [{ x: 20, name: 'Search' }, { x: 290, name: 'Answer' }, { x: 560, name: 'Check' }]
const loop = [{ x: 860, name: 'Plan' }, { x: 1120, name: 'Search' }, { x: 1380, name: 'Judge' }]
const W = 200
</script>

<template>
  <svg class="mini-vis" viewBox="0 0 1600 236" role="img" aria-label="Today, 1 pass: search, answer, check, the same 3 steps for every question. An agent loop, not built: plan, search, judge, then search again until done, so steps and cost vary." font-family="Inter, Helvetica, Arial, sans-serif">
    <rect x="0" y="0" width="1600" height="236" fill="#ffffff" />
    <!-- today: 1 pass -->
    <text x="20" y="40" style="font-size: 31px" font-weight="700" fill="#0972D3">Today: 1 pass</text>
    <template v-for="(b, i) in pass" :key="`p${i}`">
      <rect :x="b.x" y="64" :width="W" height="76" rx="8" fill="#ffffff" stroke="#0972D3" stroke-width="2.5" />
      <text :x="b.x + W / 2" y="113" text-anchor="middle" style="font-size: 31px" font-weight="600" fill="#16191F">{{ b.name }}</text>
      <template v-if="i < pass.length - 1">
        <line :x1="b.x + W + 6" :x2="pass[i + 1].x - 8" y1="102" y2="102" stroke="#0972D3" stroke-width="3" />
        <polyline :points="head(pass[i + 1].x - 8, 102)" fill="none" stroke="#0972D3" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      </template>
    </template>
    <text x="20" y="200" style="font-size: 30px" fill="#1E3A5F">The same 3 steps for every question</text>

    <!-- not built: the agent loop -->
    <text x="860" y="40" style="font-size: 31px" font-weight="700" fill="#B45309">Agent loop: not built</text>
    <template v-for="(b, i) in loop" :key="`l${i}`">
      <rect :x="b.x" y="64" :width="W" height="76" rx="8" fill="#ffffff" stroke="#B45309" stroke-width="2.5" stroke-dasharray="10 6" />
      <text :x="b.x + W / 2" y="113" text-anchor="middle" style="font-size: 31px" font-weight="600" fill="#16191F">{{ b.name }}</text>
      <template v-if="i < loop.length - 1">
        <line :x1="b.x + W + 6" :x2="loop[i + 1].x - 8" y1="102" y2="102" stroke="#B45309" stroke-width="3" />
        <polyline :points="head(loop[i + 1].x - 8, 102)" fill="none" stroke="#B45309" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      </template>
    </template>
    <!-- back to Search -->
    <path d="M1480,140 L1480,174 L1220,174 L1220,146" fill="none" stroke="#B45309" stroke-width="3" stroke-dasharray="10 6" stroke-linejoin="round" />
    <polyline :points="head(1220, 146, 'u')" fill="none" stroke="#B45309" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
    <text x="860" y="222" style="font-size: 30px" fill="#1E3A5F">Search again until done: steps and cost vary</text>
  </svg>
</template>

<style scoped>
.mini-vis { display: block; width: 900px; height: auto; margin: 0 auto; border: 1px solid #d5dbdb; }
html.dark .mini-vis { border-color: #34404d; }
</style>
