<script setup lang="ts">
// Walkthrough: follow-up questions, browser side and server side (illustrative content).
// Browser: the Backstage plugin keeps only the session id and the thread on screen, in memory
// (frontend/packages/backstage-plugin-rag/src/chat/conversation.ts:4-7), and sends the id as
// x-rag-session-id. Server: reads the latest 3 turns (CONVERSATION_WINDOW_TURNS), turns the follow-up
// into a standalone question with 1 Converse call, retrieves again, saves the turn (24 h expiry), and only
// then returns the answer (src/modules/router/router.ts: record, then return).
// "New conversation" clears the browser side.
import { computed } from 'vue'
import AnimStage from './AnimStage.vue'
import ANode from './ANode.vue'
import AEdge from './AEdge.vue'
import AToken from './AToken.vue'
import ACount from './ACount.vue'
import ATrace, { type Hop } from './ATrace.vue'
import { range } from './step'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })
const s = computed(() => props.step)

const BY = 105 // browser row
const SY = 265 // server row
const p = {
  q1: `M110,${BY + 31} L110,${SY - 33}`,
  id: `M175,${SY - 31} L285,${BY + 33}`,
  q2: `M470,${BY + 31} L470,${SY - 33}`,
  rw: `M566,${SY} L588,${SY}`,
  a2: `M680,${SY - 31} L680,${BY + 33}`,
  save: `M720,${SY + 31} L720,380 L392,380`,
}

// Step 5, in execution order: the server saves the turn, then answer 2 goes back to the browser.
const saveThenAnswer: Hop[] = [
  { d: p.save, kind: 'x', token: 'turn', bx: 720, by: 362 },
  { d: p.a2, token: 'A2', label: 'answer 2', bx: 680, by: 200, lx: 698, ly: 205 },
]
// Turn 1 is context once turn 2 is under way; it dims on steps 3 to 5 and returns on the last step.
const old = range(3, 5)

const captions = [
  'A follow-up has 2 sides: the browser and the server',
  'Turn 1 goes out with no session id; the server starts a session',
  'The answer brings back a session id; the plugin keeps only the id, in memory',
  'Turn 2 sends the id; the server reads the latest 3 turns from DynamoDB',
  '1 Converse call turns the follow-up into a full question; the search uses it',
  'The server saves the turn (latest 3 kept, 24 h expiry), then answer 2 goes back',
  '"New conversation" clears the thread and the id in the browser',
]
</script>

<template>
  <AnimStage :step="s" :w="900" :h="420" :caption="captions">
    <!-- lanes -->
    <rect x="10" y="14" width="880" height="160" rx="12" fill="none" stroke="var(--slate)" stroke-width="1.5" />
    <text x="24" y="38" font-weight="750" style="font-size: 16px; fill: var(--muted)">Browser: Backstage plugin, in memory</text>
    <rect x="10" y="196" width="880" height="218" rx="12" fill="none" stroke="var(--slate)" stroke-width="1.5" />

    <!-- browser side -->
    <ANode :x="110" :y="BY" :w="170" :h="60" label="Turn 1" sub="no session id" kind="q" :at="1" :hi="1" :dim="old" :size="17" />
    <ANode :x="290" :y="BY" :w="170" :h="60" label="Keeps the id" sub="in memory only" kind="q" :at="2" :hi="2" :size="17" />
    <ANode :x="470" :y="BY" :w="170" :h="60" label="Turn 2" sub="x-rag-session-id" kind="q" :at="3" :hi="3" :size="17" />
    <ANode :x="680" :y="BY" :w="140" :h="60" label="Answer 2" sub="new citations" kind="q" :at="5" :hi="5" :size="17" />
    <ANode :x="828" :y="BY" :w="116" :h="60" label="New" sub="conversation" kind="x" :at="6" :hi="6" :size="17" />
    <text class="anim-fade" :opacity="s >= 6 ? 1 : 0" x="828" y="160" text-anchor="middle" font-weight="650"
      style="font-size: 14px; fill: var(--muted)">clears thread + id</text>

    <!-- server side -->
    <ANode :x="110" :y="SY" :w="170" :h="60" label="New session" sub="no earlier turns" kind="x" :at="1" :hi="1" :dim="old" :size="17" />
    <!-- sub=" " keeps the label on the upper line; the slot draws the sub line with its counter -->
    <ANode :x="470" :y="SY" :w="190" :h="60" label="Reads the turns" sub=" " kind="x" :at="3" :hi="3" :size="17">
      <text x="470" :y="SY + 16" text-anchor="middle" style="font-size: 14px; fill: var(--muted)">latest <ACount :value="3" :at="3" :ms="600" />, by id</text>
    </ANode>
    <ANode :x="680" :y="SY" :w="180" :h="60" label="Full question" sub="1 Converse call" kind="q" :at="4" :hi="4" :size="17" />
    <g class="anim-fade" :opacity="s >= 4 ? 1 : 0">
      <text x="705" y="322" text-anchor="end" font-weight="700" style="font-size: 15px; fill: var(--blue)">"Which payment types offered on the website</text>
      <text x="705" y="342" text-anchor="end" font-weight="700" style="font-size: 15px; fill: var(--blue)">work for click and collect?"</text>
    </g>
    <ANode :x="240" :y="380" :w="300" :h="50" label="Saves the turn" sub=" " kind="x" :at="5" :hi="5" :size="16">
      <text x="240" :y="395" text-anchor="middle" style="font-size: 14px; fill: var(--muted)">keeps the latest 3; expires <ACount :value="24" :at="5" /> h after</text>
    </ANode>

    <!-- flows -->
    <AEdge :d="p.q1" kind="q" :at="1" :hi="1" :flow="1" :dim="old" label="question" :lx="118" :ly="190" anchor="start" :size="15" />
    <AEdge :d="p.id" kind="q" :at="2" :hi="2" :flow="2" label="answer + sessionId" :lx="238" :ly="190" anchor="start" :size="15" />
    <AEdge :d="p.q2" kind="q" :at="3" :hi="3" :flow="3" label="follow-up + id" :lx="478" :ly="190" anchor="start" :size="15" />
    <AEdge :d="p.rw" kind="x" :at="4" :hi="4" :flow="4" />
    <ATrace :at="5" :hops="saveThenAnswer" :ms="1100" />
    <text class="anim-label" :opacity="s >= 5 ? 1 : 0" x="560" y="374" text-anchor="middle" font-weight="600"
      style="font-size: 15px; fill: var(--muted); paint-order: stroke; stroke: var(--page); stroke-width: 4px">save turn</text>

    <!-- drawn after the flows, with a halo, so the edges that cross it do not cut the text -->
    <text x="876" y="402" text-anchor="end" font-weight="750" style="font-size: 16px; fill: var(--muted); paint-order: stroke; stroke: var(--page); stroke-width: 5px">Server: query Lambda and DynamoDB</text>

    <AToken :d="p.q1" :at="1" :until="2" label="Q1" :size="15" :ms="900" />
    <AToken :d="p.id" :at="2" :until="3" label="sessionId" :size="15" :ms="900" />
    <AToken :d="p.q2" :at="3" :until="4" label="Q2 + id" :size="15" :ms="900" />
  </AnimStage>
</template>
