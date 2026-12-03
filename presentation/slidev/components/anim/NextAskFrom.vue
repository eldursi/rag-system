<script setup lang="ts">
// What's next (1 of 3): ask from where you already work. Every channel calls the same Ask the Docs API
// (API Gateway POST /query -> the Query Lambda), so each answer keeps the same checks.
// Steps: 0 the API alone · 1 today's 2 routes (Backstage plugin, agent skill) · 2 option: our own MCP server
// (D-152, D-162, D-207) · 3 option: a Slack app · 4 option: Microsoft Teams or Microsoft 365 Copilot.
// AWS services use the official icons (public/aws-icons/); products outside AWS use a neutral NGlyph
// and their name as text, never a brand logo. Dashed card = an option, nothing built.
import { computed } from 'vue'
import AnimStage from './AnimStage.vue'
import AEdge from './AEdge.vue'
import AToken from './AToken.vue'
import NGlyph, { type Glyph } from './NGlyph.vue'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })
const s = computed(() => props.step)
const LAST = 4

const halo = 'paint-order: stroke; stroke: var(--page); stroke-width: 5px'
// The API: the AWS Cloud group in the middle.
const AX1 = 330, AX2 = 630, AY1 = 78, AY2 = 322
const IY = 196 // icon row
const APIGW = 420, LAMBDA = 545

type C = { id: string, at: number, x1: number, x2: number, y: number, glyph: Glyph, name: string, sub: string[], today: boolean, d: string, tok: string }
const cards: C[] = [
  { id: 'backstage', at: 1, x1: 14, x2: 264, y: 132, glyph: 'browser', name: 'Backstage', sub: ['the Ask the Docs', 'plugin'], today: true,
    d: `M266,132 C300,132 300,170 ${AX1 - 4},176`, tok: 'question' },
  { id: 'skill', at: 1, x1: 14, x2: 264, y: 272, glyph: 'terminal', name: 'Agent skill', sub: ['ask-dunelm-docs,', 'in a coding agent'], today: true,
    d: `M266,272 C300,272 300,226 ${AX1 - 4},220`, tok: 'question' },
  { id: 'mcp', at: 2, x1: 690, x2: 954, y: 84, glyph: 'mcp', name: 'Our own MCP server', sub: ['Cursor, Kiro or', 'any MCP agent'], today: false,
    d: `M688,84 C660,84 660,150 ${AX2 + 4},160`, tok: 'question' },
  { id: 'slack', at: 3, x1: 690, x2: 954, y: 202, glyph: 'chat', name: 'A Slack app', sub: ['ask in a channel', 'or a direct message'], today: false,
    d: `M688,202 L${AX2 + 4},202`, tok: 'question' },
  { id: 'teams', at: 4, x1: 690, x2: 954, y: 320, glyph: 'chats', name: 'Microsoft Teams', sub: ['or Microsoft 365', 'Copilot'], today: false,
    d: `M688,320 C660,320 660,252 ${AX2 + 4},244`, tok: 'question' },
]
const H2 = 44 // half a card's height
const shown = (c: C) => s.value >= c.at
const lit = (c: C) => s.value === c.at
// Each new route moves on its own click; on the last click every route moves.
const fl = (c: C) => [c.at, LAST]

const captions = [
  'Every answer comes from 1 API, with the same checks',
  'Today: Backstage and the agent skill',
  'Option: our own MCP server, for any MCP agent',
  'Option: a Slack app that calls the same API',
  'Option: Teams or Microsoft 365 Copilot, through the same API',
]
</script>

<template>
  <AnimStage :step="s" :w="968" :h="372" :caption="captions">
    <!-- the API, in the AWS Cloud group -->
    <rect :x="AX1" :y="AY1" :width="AX2 - AX1" :height="AY2 - AY1" fill="none" stroke="var(--slate)" stroke-width="2" />
    <image href="/aws-icons/AWSCloudlogo.svg" :x="AX1" :y="AY1" width="30" height="30" />
    <text :x="AX1 + 38" :y="AY1 + 21" font-weight="700" style="font-size: 15px">AWS Cloud (eu-west-1)</text>
    <text :x="(AX1 + AX2) / 2" :y="AY1 + 62" text-anchor="middle" font-weight="800" style="font-size: 20px; fill: var(--blue)">Ask the Docs API</text>
    <image href="/aws-icons/AmazonAPIGateway.svg" :x="APIGW - 24" :y="IY - 24" width="48" height="48" />
    <image href="/aws-icons/AWSLambda.svg" :x="LAMBDA - 24" :y="IY - 24" width="48" height="48" />
    <path :d="`M${APIGW + 28},${IY} L${LAMBDA - 30},${IY}`" fill="none" stroke="var(--blue)" stroke-width="2" marker-end="url(#anim-arrow)" />
    <text :x="APIGW" :y="IY + 44" text-anchor="middle" font-weight="700" :style="`font-size: 15px; ${halo}`">Amazon</text>
    <text :x="APIGW" :y="IY + 61" text-anchor="middle" font-weight="700" :style="`font-size: 15px; ${halo}`">API Gateway</text>
    <text :x="APIGW" :y="IY + 79" text-anchor="middle" font-weight="600" :style="`font-size: 14px; fill: var(--muted); ${halo}`">POST /query</text>
    <text :x="LAMBDA" :y="IY + 44" text-anchor="middle" font-weight="700" :style="`font-size: 15px; ${halo}`">AWS Lambda</text>
    <text :x="LAMBDA" :y="IY + 61" text-anchor="middle" font-weight="600" :style="`font-size: 14px; fill: var(--muted); ${halo}`">Query Lambda</text>

    <!-- the routes in: an arrow per channel, drawn when its card appears -->
    <AEdge v-for="c in cards" :key="'e' + c.id" :d="c.d" kind="q" :at="c.at" :hi="c.at" :flow="fl(c)" />
    <AToken v-for="c in cards" :key="'t' + c.id" :d="c.d" :at="c.at" :until="c.at + 1" :label="c.tok" kind="q" :size="14" :ms="1100" vanish :hold="300" />

    <!-- the channels: solid card = today, dashed card = an option -->
    <g v-for="c in cards" :key="c.id" class="anim-node" :class="{ 'is-hidden': !shown(c) }" :opacity="shown(c) ? 1 : 0">
      <rect :x="c.x1" :y="c.y - H2" :width="c.x2 - c.x1" :height="2 * H2" rx="10" :fill="lit(c) ? 'var(--tint-blue)' : 'var(--card)'"
        stroke="var(--blue)" :stroke-width="lit(c) ? 3.5 : 2" :stroke-dasharray="c.today ? undefined : '8 5'" class="anim-fade" />
      <NGlyph :x="c.x1 + 34" :y="c.y" :type="c.glyph" kind="q" :size="42" :lit="lit(c)" />
      <text :x="c.x1 + 66" :y="c.y - 10" font-weight="700" style="font-size: 18px">{{ c.name }}</text>
      <text v-for="(l, i) in c.sub" :key="i" :x="c.x1 + 66" :y="c.y + 12 + i * 18" font-weight="600" style="font-size: 15px; fill: var(--muted)">{{ l }}</text>
      <!-- tag on the top edge: today or option, so the difference is not only the dashed line -->
      <rect :x="c.x2 - 76" :y="c.y - H2 - 12" width="64" height="24" rx="12" fill="var(--card)"
        :stroke="c.today ? 'var(--slate)' : 'var(--blue)'" stroke-width="2" :stroke-dasharray="c.today ? undefined : '5 3'" />
      <text :x="c.x2 - 44" :y="c.y - H2 + 5" text-anchor="middle" font-weight="800"
        :style="`font-size: 14px; fill: ${c.today ? 'var(--slate)' : 'var(--blue)'}`">{{ c.today ? 'today' : 'option' }}</text>
    </g>
  </AnimStage>
</template>
