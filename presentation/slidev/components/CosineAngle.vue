<script setup lang="ts">
// Cosine similarity as an angle (section 04). Three passage vectors and one question vector from
// a common origin, drawn in 2 dimensions. Values are illustrative (cos of the drawn angle), not
// Titan V2 output. The long and the short arrow on the same line show that length is ignored.
const O = { x: 190, y: 296 }
const at = (deg: number, r: number) => ({ x: O.x + r * Math.cos(deg * Math.PI / 180), y: O.y - r * Math.sin(deg * Math.PI / 180) })
type V = { id: string, deg: number, len: number, cls: string, lab: string, sub: string, dx: number, dy: number, anchor?: string }
const q: V = { id: 'q', deg: 38, len: 230, cls: 'q', lab: 'Question', sub: 'its vector', dx: 10, dy: 4 }
const vs: V[] = [
  { id: 'a', deg: 46, len: 165, cls: 'p hit', lab: 'Escalation passage', sub: 'angle 8° · cos 0.99', dx: -12, dy: -8, anchor: 'end' },
  { id: 'c', deg: 0, len: 240, cls: 'p', lab: 'Deployment passage', sub: 'angle 38° · cos 0.79', dx: -4, dy: -32, anchor: 'end' },
  { id: 'b', deg: 128, len: 190, cls: 'p', lab: 'Onboarding passage', sub: 'angle 90° · cos 0.00', dx: 30, dy: -34, anchor: 'middle' },
]
const head = (v: V) => {
  const e = at(v.deg, v.len), a = v.deg * Math.PI / 180
  const b = { x: e.x - 13 * Math.cos(a), y: e.y + 13 * Math.sin(a) }
  const n = { x: 6.5 * Math.sin(a), y: 6.5 * Math.cos(a) }
  return `${b.x + n.x},${b.y + n.y} ${e.x},${e.y} ${b.x - n.x},${b.y - n.y}`
}
const arc = (d1: number, d2: number, r: number) => {
  const s = at(d1, r), e = at(d2, r)
  return `M${s.x},${s.y} A${r},${r} 0 0 ${d2 > d1 ? 0 : 1} ${e.x},${e.y}`
}
const long = at(46, 265)
</script>

<template>
  <svg class="cos" viewBox="0 0 540 320" role="img" aria-label="Cosine similarity drawn as angles. The question vector points at 38 degrees. The escalation passage points at 46 degrees: an angle of 8 degrees, cosine 0.99, the best match. The deployment passage is 38 degrees away, cosine 0.79. The onboarding passage is 90 degrees away, cosine 0, low similarity. A longer arrow on the escalation passage's line has the same cosine, because only direction counts. Illustrative values." font-family="Inter, Helvetica, Arial, sans-serif">
    <line :x1="20" :y1="O.y" :x2="530" :y2="O.y" class="axis" />
    <line :x1="O.x" y1="10" :x2="O.x" y2="316" class="axis" />
    <!-- same direction, longer: same cosine -->
    <line :x1="O.x" :y1="O.y" :x2="long.x" :y2="long.y" class="ghost" />
    <text :x="long.x + 8" :y="long.y + 4" class="gl">longer: same cosine</text>
    <path :d="arc(38, 46, 120)" class="arc hit" />
    <path :d="arc(38, 0, 80)" class="arc" />
    <path :d="arc(38, 128, 55)" class="arc" />
    <g v-for="v in [...vs, q]" :key="v.id" :class="v.cls">
      <line :x1="O.x" :y1="O.y" :x2="at(v.deg, v.len).x" :y2="at(v.deg, v.len).y" class="ln" />
      <polyline :points="head(v)" class="hd" />
      <text :x="at(v.deg, v.len).x + v.dx" :y="at(v.deg, v.len).y + v.dy" :text-anchor="v.anchor ?? 'start'" class="lb">{{ v.lab }}</text>
      <text :x="at(v.deg, v.len).x + v.dx" :y="at(v.deg, v.len).y + v.dy + 19" :text-anchor="v.anchor ?? 'start'" class="sb">{{ v.sub }}</text>
    </g>
  </svg>
</template>

<style scoped>
.cos { display: block; width: 100%; height: auto; }
.axis { stroke: var(--line); stroke-width: 1.5; }
.ln { stroke-width: 3; }
.hd { fill: none; stroke-width: 3; stroke-linejoin: round; }
.q .ln, .q .hd { stroke: var(--blue); }
.p .ln, .p .hd { stroke: var(--slate); }
.hit .ln, .hit .hd { stroke: var(--green); }
.lb { font-size: 17px; font-weight: 750; fill: var(--text); }
.q .lb { fill: var(--blue); }
.hit .lb { fill: var(--green); }
.sb { font-size: 15px; font-weight: 600; fill: var(--muted); }
.arc { fill: none; stroke: var(--slate); stroke-width: 1.6; stroke-dasharray: 3 3; }
.arc.hit { stroke: var(--green); stroke-width: 2.4; stroke-dasharray: none; }
.ghost { stroke: var(--green); stroke-width: 2; stroke-dasharray: 2 5; }
.gl { font-size: 14px; font-weight: 600; fill: var(--green); }
</style>
