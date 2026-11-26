<script setup lang="ts">
// Slide 12: the 2 routes to the API. Employee -> Backstage -> API is the intended route. Anyone with
// the URL can call the API directly in mode none (ADR-0019); mode secret-header refuses that call,
// because only the Backstage backend holds the shared x-rag-proxy-secret (ADR-0020).
// Same style as ArchDiagram: white background, thin lines, open arrowheads, official icons.
// Sizes: viewBox 1600 shown at 900 px, so 30-unit text projects at 24.8 pt at 1920 px.
const head = (x: number, y: number) => `${x - 16},${y - 9} ${x},${y} ${x - 16},${y + 9}`
</script>

<template>
  <svg class="mini-vis" viewBox="0 0 1600 220" role="img" aria-label="2 routes to the API. Intended: employee, Backstage, API Gateway. Anyone with the URL can call the API Gateway directly in mode none; mode secret-header refuses that call." font-family="Inter, Helvetica, Arial, sans-serif">
    <rect x="0" y="0" width="1600" height="220" fill="#ffffff" />
    <!-- intended route -->
    <rect x="20" y="18" width="270" height="80" rx="8" fill="#ffffff" stroke="#1E3A5F" stroke-width="2.5" />
    <text x="155" y="69" text-anchor="middle" style="font-size: 31px" font-weight="600" fill="#16191F">Employee</text>
    <line x1="296" x2="412" y1="58" y2="58" stroke="#0972D3" stroke-width="3" />
    <polyline :points="head(412, 58)" fill="none" stroke="#0972D3" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
    <rect x="420" y="18" width="320" height="80" rx="8" fill="#ffffff" stroke="#1E3A5F" stroke-width="2.5" />
    <image href="/icons/backstage.svg" x="440" y="30" width="56" height="56" />
    <text x="512" y="69" style="font-size: 31px" font-weight="600" fill="#16191F">Backstage</text>
    <line x1="746" x2="1172" y1="58" y2="58" stroke="#0972D3" stroke-width="3" />
    <polyline :points="head(1172, 58)" fill="none" stroke="#0972D3" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
    <text x="958" y="44" text-anchor="middle" style="font-size: 30px" font-weight="700" fill="#0972D3">intended route</text>

    <!-- the API -->
    <rect x="1180" y="18" width="400" height="184" rx="8" fill="#ffffff" stroke="#1E3A5F" stroke-width="2.5" />
    <image href="/icons/apigw.svg" x="1348" y="32" width="64" height="64" />
    <text x="1380" y="138" text-anchor="middle" style="font-size: 31px" font-weight="600" fill="#16191F">API Gateway</text>
    <text x="1380" y="176" text-anchor="middle" style="font-size: 30px" fill="#1E3A5F">POST /query</text>

    <!-- the direct route -->
    <rect x="20" y="122" width="400" height="80" rx="8" fill="#ffffff" stroke="#B45309" stroke-width="2.5" stroke-dasharray="10 6" />
    <text x="220" y="173" text-anchor="middle" style="font-size: 31px" font-weight="600" fill="#16191F">Anyone with the URL</text>
    <line x1="426" x2="1172" y1="162" y2="162" stroke="#B45309" stroke-width="3" stroke-dasharray="10 6" />
    <polyline :points="head(1172, 162)" fill="none" stroke="#B45309" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
    <text x="450" y="148" style="font-size: 30px" font-weight="700" fill="#B45309">mode none (today): gets in</text>
    <circle cx="1110" cy="162" r="20" fill="#D13212" />
    <path d="M1101,153 L1119,171 M1119,153 L1101,171" stroke="#ffffff" stroke-width="4" stroke-linecap="round" />
    <text x="1080" y="206" text-anchor="end" style="font-size: 30px" font-weight="700" fill="#D13212">mode secret-header: refused</text>
  </svg>
</template>

<style scoped>
.mini-vis { display: block; width: 900px; height: auto; margin: 0 auto; border: 1px solid #d5dbdb; }
html.dark .mini-vis { border-color: #34404d; }
</style>
