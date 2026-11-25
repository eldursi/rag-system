<script setup lang="ts">
// Slide 2: the problem the talk starts from (owner, 2026-11-19). Our docs sit in 3 tools:
// Backstage TechDocs, GitLab and Confluence. Each tool has its own search, and a link from one
// tool to another is added by hand. TechDocs pages are built from Markdown in GitLab repos, so a
// dotted line joins the 2 panels.
// Why this opening: internal-docs RAG talks open with the scattered-docs problem before RAG
// (docs/research/rag-internal-docs-talks-2026-11-19.md).
// Style: the AWS style of the other diagrams (white background, thin grey boxes, dashed boxes for
// systems outside AWS, open arrowheads, blue outline on the part in focus, the rest at 40%).
// Steps: 0 = the 3 tools and 1 person; 1 = finding (each search in focus); 2 = linking (the links
// by hand appear, in focus); 3 = the whole picture again (the PDF shows the last step).
// Sizes: viewBox 1800 wide shown at 900 px (x 0.5); 33-unit text projects at 24.3 pt at 1920 px.
// The links by hand run above the documents, so they never cross the "own search" labels.
import { computed } from 'vue'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })

const PW = 520
const PH = 300
const PY = 70
const px = [60, 640, 1220]
const tools = [
  { name: 'Backstage TechDocs', sub: 'built from GitLab repos' },
  { name: 'GitLab', sub: '960 projects on our list' },
  { name: 'Confluence', sub: '127 spaces on our list' },
]
const doc = (p: number, k: number) => ({ x: px[p] + 40 + k * 100, y: PY + 140 })
const U = { x: 560, y: 560 }

const findOp = computed(() => (props.step === 2 ? 0.4 : 1))
const linkOp = computed(() => (props.step === 1 ? 0.4 : 1))
const searchStroke = computed(() => (props.step === 1 ? '#0972D3' : '#545B64'))
const say = computed(() => [
  'Our docs sit in 3 tools, and we ask questions in Backstage',
  'To find a page, you search each tool and must know where to look',
  'A link from one tool to another is added by hand, if at all',
  'The goal: 1 question, and an answer that links to the pages',
][Math.min(props.step, 3)])

// Open arrowhead pointing in direction (dx, dy) at the tip (x, y).
function head(x: number, y: number, dx: number, dy: number) {
  const n = Math.hypot(dx, dy)
  const ux = dx / n
  const uy = dy / n
  const L = 16
  const w = 10
  const bx = x - L * ux
  const by = y - L * uy
  return `${bx + w * uy},${by - w * ux} ${x},${y} ${bx - w * uy},${by + w * ux}`
}
const arrows = px.map((p) => {
  const tx = p + PW / 2
  const ty = PY + PH + 8
  const sx = U.x + (tx - U.x) * 0.12
  const sy = U.y - 64
  return { sx, sy, tx, ty, h: head(tx, ty, tx - sx, ty - sy) }
})
</script>

<template>
  <div class="dt-wrap">
    <svg class="dt" viewBox="0 0 1800 680" role="img" aria-label="3 dashed boxes: Backstage TechDocs, GitLab with 960 projects on our list, and Confluence with 127 spaces on our list, each with its own search. Backstage TechDocs is built from GitLab repos. 1 employee asks 'Who owns incident response?' and must search all 3. Red dashed lines show links between the tools, added by hand." font-family="Inter, Helvetica, Arial, sans-serif">
      <rect x="0" y="0" width="1800" height="680" fill="#ffffff" />

      <!-- the 3 tools -->
      <g v-for="(t, p) in tools" :key="p">
        <rect :x="px[p]" :y="PY" :width="PW" :height="PH" rx="10" fill="#ffffff" stroke="#879196" stroke-width="2.5" stroke-dasharray="9 6" />
        <text :x="px[p] + 24" :y="PY + 50" style="font-size: 36px" font-weight="700" fill="#16191F">{{ t.name }}</text>
        <text :x="px[p] + 24" :y="PY + 92" style="font-size: 33px" fill="#1E3A5F">{{ t.sub }}</text>
        <g v-for="k in 3" :key="k">
          <rect :x="doc(p, k - 1).x" :y="doc(p, k - 1).y" width="62" height="80" rx="4" fill="#ffffff" stroke="#545B64" stroke-width="3" />
          <line v-for="j in 3" :key="j" :x1="doc(p, k - 1).x + 12" :x2="doc(p, k - 1).x + 50" :y1="doc(p, k - 1).y + 14 + j * 14" :y2="doc(p, k - 1).y + 14 + j * 14" stroke="#545B64" stroke-width="3" />
        </g>
        <!-- each tool has its own search -->
        <g :opacity="findOp" class="fade">
          <rect :x="px[p] + PW - 206" :y="PY + 124" width="192" height="164" rx="8" fill="#ffffff" :stroke="step === 1 ? '#0972D3' : '#ffffff'" stroke-width="3" />
          <circle :cx="px[p] + PW - 118" :cy="PY + 172" r="24" fill="none" :stroke="searchStroke" stroke-width="4" />
          <line :x1="px[p] + PW - 101" :y1="PY + 189" :x2="px[p] + PW - 82" :y2="PY + 208" :stroke="searchStroke" stroke-width="5" stroke-linecap="round" />
          <text :x="px[p] + PW - 110" :y="PY + 266" text-anchor="middle" style="font-size: 33px" fill="#1E3A5F">own search</text>
        </g>
      </g>

      <!-- TechDocs pages are built from Markdown in GitLab repos -->
      <g>
        <line :x1="px[0] + PW + 6" :x2="px[1] - 6" :y1="PY + 70" :y2="PY + 70" stroke="#545B64" stroke-width="3" stroke-dasharray="3 7" stroke-linecap="round" />
      </g>

      <!-- links between the tools, added by hand -->
      <g v-if="step >= 2" :opacity="linkOp" class="fade">
        <path :d="`M${doc(1, 1).x + 31},${doc(1, 1).y - 6} C${doc(1, 1).x + 31},${PY + 100} ${doc(2, 0).x + 31},${PY + 100} ${doc(2, 0).x + 31},${doc(2, 0).y - 6}`" fill="none" stroke="#D13212" stroke-width="3" stroke-dasharray="10 8" />
        <path :d="`M${doc(0, 2).x + 31},${doc(0, 2).y - 6} C${doc(0, 2).x + 31},${PY + 96} ${doc(2, 1).x + 31},${PY + 96} ${doc(2, 1).x + 31},${doc(2, 1).y - 6}`" fill="none" stroke="#D13212" stroke-width="3" stroke-dasharray="10 8" />
        <text x="1490" y="46" text-anchor="middle" style="font-size: 33px" font-weight="700" fill="#D13212">links added by hand</text>
      </g>

      <!-- 1 employee, 1 question, 3 places to look -->
      <g :opacity="findOp" class="fade">
        <line v-for="(a, k) in arrows" :key="k" :x1="a.sx" :y1="a.sy" :x2="a.tx" :y2="a.ty" :stroke="step === 1 ? '#0972D3' : '#1E3A5F'" stroke-width="3" />
        <polyline v-for="(a, k) in arrows" :key="`h${k}`" :points="a.h" fill="none" :stroke="step === 1 ? '#0972D3' : '#1E3A5F'" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      </g>
      <circle :cx="U.x" :cy="U.y - 30" r="18" fill="none" stroke="#545B64" stroke-width="3" />
      <path :d="`M${U.x - 34},${U.y + 30} Q${U.x},${U.y - 20} ${U.x + 34},${U.y + 30} Z`" fill="none" stroke="#545B64" stroke-width="3" stroke-linejoin="round" />
      <text :x="U.x" :y="U.y + 74" text-anchor="middle" style="font-size: 33px" fill="#1E3A5F">an engineer, in Backstage</text>
      <rect x="820" y="512" width="640" height="84" rx="42" fill="#ffffff" stroke="#879196" stroke-width="2.5" stroke-dasharray="9 6" />
      <text x="1140" y="566" text-anchor="middle" style="font-size: 34px" fill="#16191F">"Who owns incident response?"</text>
    </svg>
    <p class="dt-cap">{{ say }}</p>
  </div>
</template>

<style scoped>
.dt { display: block; width: 900px; height: auto; margin: 0 auto; max-width: 100%; }
.dt-cap { text-align: center; font-size: 20px; margin: 0.55rem 0 0; min-height: 1.6em; }
.fade { transition: opacity .3s ease; }
@media (prefers-reduced-motion: reduce) { .fade { transition: none; } }
</style>
