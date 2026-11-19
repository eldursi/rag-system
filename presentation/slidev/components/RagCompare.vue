<script setup lang="ts">
// Slide 3, "What RAG is": the same question asked 2 ways. Left: a chat model on its own guesses.
// Right: with RAG, the system first searches our docs, then the model answers from them and
// links to the page. No analogy (owner, 2026-11-19). The "wrong answer first" order comes from
// docs/research/rag-intro-explainers-2026-11-19.md, section 3, point 2; the link-to-the-page
// ending from docs/research/rag-internal-docs-talks-2026-11-19.md.
// Style: the AWS style of ArchDiagram and MiniFlow (white background, thin grey boxes, open
// arrowheads, black numbered circles, blue outline on the part in focus, the rest at 40%).
// Steps: 0 = both panels, 1 = left in focus, 2 = right in focus, 3 = both again (the PDF shows
// the last step).
// Sizes: viewBox 1800 wide shown at 900 px, so 30-unit text projects at about 29 px at 1920 px.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })
const focus = computed(() => (props.step === 1 ? 'left' : props.step === 2 ? 'right' : ''))
const op = (side: string) => (focus.value === '' || focus.value === side ? 1 : 0.4)
const frame = (side: string) => (focus.value === side ? '#0972D3' : '#879196')

// Open arrowhead pointing in direction (dx, dy) at the tip (x, y).
function head(x: number, y: number, dx: number, dy: number) {
  const L = 16
  const w = 10
  const bx = x - L * dx
  const by = y - L * dy
  return `${bx + w * dy},${by - w * dx} ${x},${y} ${bx - w * dy},${by + w * dx}`
}
</script>

<template>
  <svg class="rc" viewBox="0 0 1800 700" role="img" aria-label="Left: a question goes straight to the language model, which guesses an owner without a source. Right: with RAG, the question first searches our docs, then the model answers from them and links to the runbook." font-family="Inter, Helvetica, Arial, sans-serif">
    <rect x="0" y="0" width="1800" height="700" fill="#ffffff" />

    <!-- left panel: the model on its own -->
    <g :opacity="op('left')" class="fade">
      <rect x="20" y="16" width="860" height="668" rx="10" fill="#ffffff" :stroke="frame('left')" stroke-width="2.5" />
      <text x="450" y="70" text-anchor="middle" style="font-size: 34px" font-weight="700" fill="#16191F">A chat model on its own</text>

      <rect x="150" y="110" width="600" height="80" rx="40" fill="#ffffff" stroke="#879196" stroke-width="2.5" stroke-dasharray="9 6" />
      <text x="450" y="161" text-anchor="middle" style="font-size: 30px" fill="#16191F">"Who owns incident response?"</text>

      <line x1="450" y1="196" x2="450" y2="262" stroke="#414D5C" stroke-width="3" />
      <polyline :points="head(450, 262, 0, 1)" fill="none" stroke="#414D5C" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />

      <rect x="270" y="270" width="360" height="110" rx="8" fill="#ffffff" stroke="#879196" stroke-width="2.5" />
      <text x="450" y="320" text-anchor="middle" style="font-size: 32px" font-weight="700" fill="#16191F">Language model</text>
      <text x="450" y="358" text-anchor="middle" style="font-size: 28px" fill="#414D5C">answers from memory</text>

      <line x1="450" y1="386" x2="450" y2="452" stroke="#414D5C" stroke-width="3" />
      <polyline :points="head(450, 452, 0, 1)" fill="none" stroke="#414D5C" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />

      <rect x="150" y="460" width="600" height="120" rx="8" fill="#ffffff" stroke="#D13212" stroke-width="3" />
      <text x="450" y="512" text-anchor="middle" style="font-size: 30px" font-weight="700" fill="#16191F">"The DevOps team owns it."</text>
      <text x="450" y="556" text-anchor="middle" style="font-size: 28px" fill="#D13212">sounds right, no source, a guess</text>

      <text x="450" y="642" text-anchor="middle" style="font-size: 28px" fill="#414D5C">It has never read our docs</text>
    </g>

    <!-- right panel: with RAG -->
    <g :opacity="op('right')" class="fade">
      <rect x="920" y="16" width="860" height="668" rx="10" fill="#ffffff" :stroke="frame('right')" stroke-width="2.5" />
      <text x="1350" y="70" text-anchor="middle" style="font-size: 34px" font-weight="700" fill="#16191F">With RAG, it searches our docs first</text>

      <rect x="1050" y="110" width="600" height="80" rx="40" fill="#ffffff" stroke="#879196" stroke-width="2.5" stroke-dasharray="9 6" />
      <text x="1350" y="161" text-anchor="middle" style="font-size: 30px" fill="#16191F">"Who owns incident response?"</text>

      <!-- 1: the question goes to the search over our pages -->
      <path d="M1150,196 L1150,262" fill="none" stroke="#414D5C" stroke-width="3" />
      <polyline :points="head(1150, 262, 0, 1)" fill="none" stroke="#414D5C" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <circle cx="1112" cy="229" r="22" fill="#232F3E" />
      <text x="1112" y="239" text-anchor="middle" style="font-size: 28px" font-weight="700" fill="#ffffff">1</text>

      <rect x="960" y="270" width="380" height="110" rx="8" fill="#ffffff" stroke="#879196" stroke-width="2.5" />
      <g v-for="k in 2" :key="k">
        <rect :x="984 + (k - 1) * 26" :y="290 + (k - 1) * 10" width="52" height="66" rx="4" fill="#ffffff" stroke="#545B64" stroke-width="3" />
        <line v-for="j in 3" :key="j" :x1="994 + (k - 1) * 26" :x2="1026 + (k - 1) * 26" :y1="300 + (k - 1) * 10 + j * 12" :y2="300 + (k - 1) * 10 + j * 12" stroke="#545B64" stroke-width="3" />
      </g>
      <text x="1196" y="320" text-anchor="middle" style="font-size: 30px" font-weight="700" fill="#16191F">Our docs</text>
      <text x="1196" y="358" text-anchor="middle" style="font-size: 28px" fill="#414D5C">find the closest</text>

      <!-- 2: the passages and the question go to the model -->
      <line x1="1346" y1="325" x2="1442" y2="325" stroke="#414D5C" stroke-width="3" />
      <polyline :points="head(1442, 325, 1, 0)" fill="none" stroke="#414D5C" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <circle cx="1394" cy="287" r="22" fill="#232F3E" />
      <text x="1394" y="297" text-anchor="middle" style="font-size: 28px" font-weight="700" fill="#ffffff">2</text>

      <rect x="1450" y="270" width="300" height="110" rx="8" fill="#ffffff" stroke="#879196" stroke-width="2.5" />
      <text x="1600" y="320" text-anchor="middle" style="font-size: 30px" font-weight="700" fill="#16191F">Language model</text>
      <text x="1600" y="358" text-anchor="middle" style="font-size: 28px" fill="#414D5C">answers from them</text>

      <!-- 3: the answer, with its source -->
      <path d="M1600,386 L1600,420 L1350,420 L1350,452" fill="none" stroke="#414D5C" stroke-width="3" stroke-linejoin="round" />
      <polyline :points="head(1350, 452, 0, 1)" fill="none" stroke="#414D5C" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      <circle cx="1475" cy="420" r="22" fill="#232F3E" />
      <text x="1475" y="430" text-anchor="middle" style="font-size: 28px" font-weight="700" fill="#ffffff">3</text>

      <rect x="1050" y="460" width="600" height="120" rx="8" fill="#ffffff" stroke="#1D8102" stroke-width="3" />
      <text x="1350" y="512" text-anchor="middle" style="font-size: 30px" font-weight="700" fill="#16191F">"The SRE team owns it. [1]"</text>
      <text x="1350" y="556" text-anchor="middle" style="font-size: 28px" fill="#1D8102" text-decoration="underline">[1] Incident Response Runbook</text>

      <text x="1350" y="642" text-anchor="middle" style="font-size: 28px" fill="#414D5C">The answer links to the page it used</text>
    </g>
  </svg>
</template>

<style scoped>
.rc { display: block; width: 900px; height: auto; margin: 0 auto; max-width: 100%; }
.fade { transition: opacity .3s ease; }
@media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
</style>
