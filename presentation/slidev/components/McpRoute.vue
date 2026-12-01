<script setup lang="ts">
// The dev-only route for AI coding tools: tool, test MCP gateway (AgentCore Gateway), API Gateway (D-207).
const head = (x: number, y: number) => `${x - 16},${y - 9} ${x},${y} ${x - 16},${y + 9}`
</script>

<template>
  <svg class="mini-vis light-art" viewBox="0 0 1600 170" role="img" aria-label="Dev only, temporary: an AI coding tool calls the tool ask_the_docs on the test MCP gateway, which calls POST /query on API Gateway. No sign-in." font-family="Inter, Helvetica, Arial, sans-serif">
    <rect x="0" y="0" width="1600" height="170" fill="#ffffff" />
    <rect x="20" y="60" width="400" height="90" rx="8" fill="#ffffff" stroke="#1E3A5F" stroke-width="2.5" />
    <text x="220" y="100" text-anchor="middle" style="font-size: 31px" font-weight="600" fill="#16191F">AI coding tool</text>
    <text x="220" y="136" text-anchor="middle" style="font-size: 30px" fill="#1E3A5F">Claude Code, Cursor, Kiro</text>
    <line x1="426" x2="582" y1="105" y2="105" stroke="#0972D3" stroke-width="3" stroke-dasharray="10 6" />
    <polyline :points="head(582, 105)" fill="none" stroke="#0972D3" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
    <text x="504" y="44" text-anchor="middle" style="font-size: 30px" font-weight="700" fill="#0972D3">MCP</text>
    <rect x="590" y="60" width="440" height="90" rx="8" fill="#ffffff" stroke="#B45309" stroke-width="2.5" stroke-dasharray="10 6" />
    <text x="810" y="100" text-anchor="middle" style="font-size: 31px" font-weight="600" fill="#16191F">Test MCP gateway</text>
    <text x="810" y="136" text-anchor="middle" style="font-size: 30px" fill="#B45309">dev only, no sign-in</text>
    <text x="810" y="44" text-anchor="middle" style="font-size: 30px" font-weight="700" fill="#B45309">temporary</text>
    <line x1="1036" x2="1172" y1="105" y2="105" stroke="#0972D3" stroke-width="3" stroke-dasharray="10 6" />
    <polyline :points="head(1172, 105)" fill="none" stroke="#0972D3" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
    <rect x="1180" y="60" width="400" height="90" rx="8" fill="#ffffff" stroke="#1E3A5F" stroke-width="2.5" />
    <image href="/icons/apigw.svg" x="1200" y="73" width="64" height="64" />
    <text x="1280" y="100" style="font-size: 31px" font-weight="600" fill="#16191F">API Gateway</text>
    <text x="1280" y="136" style="font-size: 30px" fill="#1E3A5F">POST /query</text>
  </svg>
</template>

<style scoped>
.mini-vis { display: block; width: 900px; height: auto; margin: 0 auto; border: 1px solid var(--deck-muted); }
</style>
