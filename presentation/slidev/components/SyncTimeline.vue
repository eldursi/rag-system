<script setup lang="ts">
// Two illustrative timelines. None of the durations is measured.
// view="overlap": 1 scheduled start. The 2 exports overlap; each source sends its own request when its export ends;
//   the Bedrock ingestion jobs run one after the other (1 active job in the Knowledge Base), so the second
//   IngestSource waits (WaitCapacity, 300 s).
// view="freshness": an ingest start that stays unresolved keeps the source lock for the Owner. Expiry never lets
//   a new export take it (D-258), so every later run of that source skips it without an email.
//   Timings: infra/constructs/sync-timing.ts (schedule 03:00 and 12:00 UTC, freshness alarm 22 h).
withDefaults(defineProps<{ view?: 'overlap' | 'freshness' }>(), { view: 'freshness' })

const X0 = 170, PX = 15.6
const x = (h: number) => X0 + h * PX
const starts = [0, 9, 24, 33, 48]        // 03:00, 12:00, 03:00, 12:00, 03:00
const clock = ['03:00', '12:00', '03:00', '12:00', '03:00']

const OX = 250, OPX = 100
const ox = (h: number) => OX + h * OPX
const hours = [0, 1, 2, 3, 4, 5, 6]
</script>

<template>
  <svg v-if="view === 'freshness'" class="tl" viewBox="0 0 1000 268" role="img" aria-label="Illustrative timeline over 50 hours. Scheduled starts at 03:00 and 12:00 UTC. When every run completes, the last complete sync advances at each run. When the 12:00 run ends with an ingestion start that stays unresolved, the source lock stays held for the Owner; expiry does not let a new export take it. The 03:00 and 12:00 runs the next day skip the source without an email. The freshness alarm fires after 22 hours without a complete sync. When the oldest snapshot is over 48 hours old, the API marks the index stale and Backstage displays a warning. The index is current again only after the Owner recovers the lock and a later run records a complete sync." font-family="Inter, Helvetica, Arial, sans-serif">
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
    <text x="10" y="150" class="rl">Start unresolved</text>
    <text x="10" y="170" class="rs">lock stays</text>
    <rect :x="x(0)" y="136" :width="2 * PX" height="26" rx="4" class="run ok" />
    <text :x="x(0) + 2 * PX + 6" y="155" class="mk">✓</text>
    <rect :x="x(9)" y="136" :width="2 * PX" height="26" rx="4" class="run bad" />
    <rect :x="x(10)" y="168" :width="40.5 * PX" height="14" rx="3" class="lock" />
    <text :x="x(22) + 8" y="200" class="lk">Lock stays until the Owner recovers it</text>
    <g v-for="h in [24, 33, 48]" :key="'s' + h">
      <text :x="x(h) + 8" y="155" class="skip">✗ skipped</text>
    </g>

    <!-- freshness signals -->
    <line :x1="x(22)" :x2="x(22)" y1="112" y2="230" class="sig" />
    <text :x="x(22) - 6" y="124" text-anchor="end" class="sl">22 h: freshness alarm</text>
    <line :x1="x(47.6)" :x2="x(47.6)" y1="112" y2="230" class="sig" />
    <text :x="x(47.6) - 6" y="124" text-anchor="end" class="sl">Over 48 h: stale flag; Backstage warns</text>
  </svg>

  <svg v-else class="tl" viewBox="0 0 1000 336" role="img" aria-label="Illustrative timeline of 1 scheduled start, in hours after 03:00 UTC; the durations are examples, not measurements. The GitLab export and the Confluence export run at the same time. The Confluence export ends first, at 1.5 hours, and sends its own ingestion request, so its ingestion job starts at once and runs until 3.5 hours. The GitLab export ends at 2.5 hours and sends its own request. Its IngestSource waits, checking every 300 seconds, because the Knowledge Base runs only 1 ingestion job at a time. The GitLab ingestion job starts at 3.5 hours, after the Confluence job ends." font-family="Inter, Helvetica, Arial, sans-serif">
    <!-- axis -->
    <line :x1="ox(0)" :x2="ox(6.4)" y1="268" y2="268" class="ax" />
    <g v-for="h in hours" :key="'h' + h">
      <line :x1="ox(h)" :x2="ox(h)" y1="36" y2="274" class="tick" />
      <text :x="ox(h)" y="306" text-anchor="middle" class="tt">{{ h }} h</text>
    </g>
    <text x="10" y="306" class="tt">after the 03:00 start</text>
    <text :x="ox(0)" y="26" text-anchor="middle" class="th">schedule fires for both sources</text>

    <!-- exports overlap -->
    <text x="10" y="76" class="rl">GitLab export</text>
    <text x="10" y="96" class="rs">ExportSource</text>
    <rect :x="ox(0)" y="60" :width="2.5 * OPX" height="34" rx="4" class="run ex" />
    <text :x="ox(0) + 10" y="83" class="bl">exports 2.5 h</text>

    <text x="10" y="136" class="rl">Confluence export</text>
    <text x="10" y="156" class="rs">ExportSource</text>
    <rect :x="ox(0)" y="120" :width="1.5 * OPX" height="34" rx="4" class="run ex" />
    <text :x="ox(0) + 10" y="143" class="bl">exports 1.5 h</text>

    <!-- each export publishes its own request -->
    <line :x1="ox(1.5)" :x2="ox(1.5)" y1="154" y2="196" class="rq" />
    <text :x="ox(1.5) - 8" y="178" text-anchor="end" class="sl">own request</text>
    <line :x1="ox(2.5)" :x2="ox(2.5)" y1="94" y2="242" class="rq" />
    <text :x="ox(2.5) + 8" y="116" class="sl">own request</text>

    <!-- ingestion jobs one after the other -->
    <text x="10" y="206" class="rl">Confluence ingest</text>
    <text x="10" y="226" class="rs">IngestSource</text>
    <rect :x="ox(1.5)" y="190" :width="2 * OPX" height="34" rx="4" class="run ok" />
    <text :x="ox(1.5) + 10" y="213" class="bl">Bedrock job</text>

    <text x="10" y="256" class="rl">GitLab ingest</text>
    <text x="10" y="276" class="rs">IngestSource</text>
    <rect :x="ox(2.5)" y="240" :width="1 * OPX" height="26" rx="4" class="run bad" />
    <text :x="ox(2.5) + 6" y="259" class="skip" style="font-size: 14px">capacity wait</text>
    <rect :x="ox(3.5)" y="240" :width="1 * OPX" height="26" rx="4" class="run ok" />
    <text :x="ox(3.5) + 10" y="259" class="bl">Bedrock job</text>

    <text :x="ox(4.65)" y="213" class="sl">Only 1 ingestion job is active</text>
    <text :x="ox(4.65)" y="233" class="sl">in the Knowledge Base at a time</text>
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
.run.ex { fill: var(--tint-blue); stroke: var(--blue); stroke-width: 2; }
.run.bad { fill: var(--tint-amber); stroke: var(--amber); stroke-width: 2; stroke-dasharray: 5 3; }
.lock { fill: var(--tint-amber); stroke: var(--amber); stroke-width: 1.5; }
.lk { font-size: 15.5px; font-weight: 600; fill: var(--amber); }
.mk { font-size: 18px; font-weight: 800; fill: var(--green); }
.skip { font-size: 16px; font-weight: 800; fill: var(--amber); }
.sig { stroke: var(--amber); stroke-width: 2; }
.sl { font-size: 15.5px; font-weight: 700; fill: var(--amber); }
.bl { font-size: 15px; font-weight: 700; fill: var(--text); }
.rq { stroke: var(--amber); stroke-width: 2; stroke-dasharray: 5 3; }
</style>
