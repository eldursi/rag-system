<script setup lang="ts">
// Illustrative scenario built from the configured timings (infra/constructs/sync-timing.ts,
// ingest-all-construct.ts, contracts/query-settings.ts). Hour 0 = a complete sync of one source.
// Row 1: every scheduled run completes. Row 2: the 12:00 run ends with an unknown job outcome,
// IngestAll took its lock when indexing started (about 1 h after the run start, illustrative); after an unknown
// outcome it keeps it until its expiry, 24 h 30 min after it was taken, and the next 2 runs skip silently.
const X0 = 170, PX = 15.6
const x = (h: number) => X0 + h * PX
const starts = [0, 9, 24, 33, 48]        // 03:00, 12:00, 03:00, 12:00, 03:00
const clock = ['03:00', '12:00', '03:00', '12:00', '03:00']
</script>

<template>
  <svg class="tl" viewBox="0 0 1000 268" role="img" aria-label="Illustrative timeline over 50 hours. Scheduled starts at 03:00 and 12:00 UTC. When every run completes, the last complete sync advances at each run. When the 12:00 run ends with an unknown ingestion outcome, the IngestAll lock, taken when indexing started, is kept until it expires 24 hours 30 minutes after it was taken; the 03:00 and 12:00 runs the next day skip the source without an email. The freshness alarm fires 22 hours after the last complete sync, and from 48 hours every answer says the documents may be out of date. The next run after the lock expires can index again; the index is current only when that run records a complete sync." font-family="Inter, Helvetica, Arial, sans-serif">
    <!-- axis -->
    <line :x1="x(0)" :x2="x(50.5)" y1="224" y2="224" class="ax" />
    <g v-for="(h, i) in starts" :key="h">
      <line :x1="x(h)" :x2="x(h)" y1="40" y2="230" class="tick" />
      <text :x="x(h)" y="250" text-anchor="middle" class="tt">{{ clock[i] }}</text>
      <text :x="x(h)" y="30" text-anchor="middle" class="th">{{ h }} h</text>
    </g>
    <text x="10" y="250" class="tt">UTC start</text>

    <!-- row 1 -->
    <text x="10" y="76" class="rl">Every run</text>
    <text x="10" y="96" class="rs">completes</text>
    <g v-for="h in starts" :key="'a' + h">
      <rect :x="x(h)" y="62" :width="2 * PX" height="26" rx="4" class="run ok" />
      <text :x="x(h) + 2 * PX + 6" y="81" class="mk">✓</text>
    </g>

    <!-- row 2 -->
    <text x="10" y="150" class="rl">Unknown job</text>
    <text x="10" y="170" class="rs">outcome</text>
    <rect :x="x(0)" y="136" :width="2 * PX" height="26" rx="4" class="run ok" />
    <text :x="x(0) + 2 * PX + 6" y="155" class="mk">✓</text>
    <rect :x="x(9)" y="136" :width="2 * PX" height="26" rx="4" class="run bad" />
    <rect :x="x(10)" y="168" :width="24.5 * PX" height="14" rx="3" class="lock" />
    <text :x="x(10) + 6" y="200" class="lk">IngestAll lock: expires 24 h 30 min after it was taken</text>
    <g v-for="h in [24, 33]" :key="'s' + h">
      <text :x="x(h) + 8" y="155" class="skip">✗ skipped</text>
    </g>
    <rect :x="x(48)" y="136" :width="2 * PX" height="26" rx="4" class="run ok" />
    <text :x="x(48) + 2 * PX + 6" y="155" class="mk">✓</text>

    <!-- freshness signals -->
    <line :x1="x(22)" :x2="x(22)" y1="112" y2="230" class="sig" />
    <text :x="x(22) - 6" y="124" text-anchor="end" class="sl">22 h: freshness alarm</text>
    <line :x1="x(47.6)" :x2="x(47.6)" y1="112" y2="230" class="sig" />
    <text :x="x(47.6) - 6" y="124" text-anchor="end" class="sl">48 h after the oldest snapshot: answers warn</text>
  </svg>
</template>

<style scoped>
.tl { display: block; width: 100%; height: auto; }
.ax { stroke: var(--slate); stroke-width: 2; }
.tick { stroke: var(--line); stroke-width: 1.2; stroke-dasharray: 3 4; }
.tt { font-size: 16px; font-weight: 700; fill: var(--text); }
.th { font-size: 14px; fill: var(--muted); }
.rl { font-size: 18px; font-weight: 750; fill: var(--text); }
.rs { font-size: 16px; fill: var(--muted); }
.run.ok { fill: var(--tint-green); stroke: var(--green); stroke-width: 2; }
.run.bad { fill: var(--tint-amber); stroke: var(--amber); stroke-width: 2; stroke-dasharray: 5 3; }
.lock { fill: var(--tint-amber); stroke: var(--amber); stroke-width: 1.5; }
.lk { font-size: 15.5px; font-weight: 600; fill: var(--amber); }
.mk { font-size: 18px; font-weight: 800; fill: var(--green); }
.skip { font-size: 16px; font-weight: 800; fill: var(--amber); }
.sig { stroke: var(--amber); stroke-width: 2; }
.sl { font-size: 15.5px; font-weight: 700; fill: var(--amber); }
</style>
