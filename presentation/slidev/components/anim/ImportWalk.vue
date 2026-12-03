<script setup lang="ts">
// Walkthrough, AWS diagram style: an edited Confluence page, imported by 1 ImportSource execution.
// Every state name and arrow is checked against the synthesized ImportSource definition (cdk synth with
// both sources configured; infra/constructs/import-source-construct.ts, import-batch-steps.ts):
//   SelectSource -> AcquireImport (Lambda invoke, acceptance Lambda) -> Acquired? -> ImportProjectsOrSpaces
//   (Distributed Map; child: ImportBatch, ImportComplete?, WaitForRetryAfter, ReturnImportResult,
//   ReturnUnsafeWrites) -> CleanupRemovedContent -> ImportResult? -> SendIndexRequest (sqs:sendMessage) -> RequestSent.
//   Acquired? default -> Skipped. The failure states are on the next slide (ImportEndings.vue).
// Schedules: 1 EventBridge Scheduler schedule per source, cron(0 3,12 * * ? *) UTC.
// Steps: 0 the schedule starts ImportSource · 1 AcquireImport takes the Source lock, or Skipped ·
// 2 the Distributed Map starts 1 child per space · 3 ImportBatch invokes the importer Lambda, which reads its
// token from Secrets Manager and the changed pages from Confluence · 4 page and metadata file land in S3 ·
// 5 CleanupRemovedContent and ImportResult? · 6 SendIndexRequest puts 1 request on SQS.
// Task states show the icon of the service they call (AStateNode): AcquireImport, ImportBatch and
// CleanupRemovedContent invoke Lambda; SendIndexRequest calls SQS. Choice and Wait states have no icon.
// Solid arrow = data flow; dashed arrow = control flow; dashed pink box = 1 execution. Space names are illustrative.
import { computed } from 'vue'
import AnimStage from './AnimStage.vue'
import ANode from './ANode.vue'
import AStateNode from './AStateNode.vue'
import AEdge from './AEdge.vue'
import AToken from './AToken.vue'
import { isHi, range, type Hi } from './step'

const props = withDefaults(defineProps<{ step?: number }>(), { step: 0 })
const s = computed(() => props.step)

// AWS resources: official icon (public/aws-icons/), official service name, then our resource name.
type R = { id: string, x: number, y: number, icon: string, name: string[], sub: string, hi: Hi, above?: boolean, right?: boolean }
const res: R[] = [
  { id: 'ddb', x: 665, y: 114, icon: 'AmazonDynamoDB', name: ['Amazon DynamoDB'], sub: 'Source lock', hi: 1, right: true },
  { id: 'secrets', x: 665, y: 210, icon: 'AWSSecretsManager', name: ['AWS Secrets', 'Manager'], sub: 'token', hi: 3 },
  { id: 'sqs', x: 665, y: 358, icon: 'AmazonSimpleQueueService', name: ['Amazon SQS'], sub: 'index requests', hi: 6 },
  { id: 'lambda', x: 775, y: 210, icon: 'AWSLambda', name: ['AWS Lambda'], sub: 'importer', hi: 3, above: true },
  { id: 's3', x: 775, y: 316, icon: 'AmazonSimpleStorageService', name: ['Amazon S3'], sub: 'corpus bucket', hi: [4, 5] },
]
const halo = 'paint-order: stroke; stroke: var(--page); stroke-width: 5px'
const nameY = (r: R, i: number) => r.right ? r.y - 4 + i * 17 : r.above ? r.y - 46 + i * 17 : r.y + 38 + i * 17
const subY = (r: R) => r.right ? r.y + 14 : r.above ? r.y - 46 + r.name.length * 17 : r.y + 38 + r.name.length * 17
const lx = (r: R) => r.right ? r.x + 28 : r.x
const anchor = (r: R) => r.right ? 'start' : 'middle'
const captions = [
  'Amazon EventBridge Scheduler starts 1 ImportSource execution per source',
  'AcquireImport takes the Source lock, or the run ends as Skipped',
  'A Distributed Map starts 1 child execution per configured space',
  'ImportBatch calls the importer: token from Secrets Manager, only changed pages',
  'The edited page and its metadata file land in the corpus bucket',
  'CleanupRemovedContent deletes spaces that left the configuration',
  'SendIndexRequest puts 1 request on SQS; the lock stays held for indexing',
]
</script>

<template>
  <AnimStage class="import-aws" :step="s" :w="960" :h="430" :caption="captions">
    <!-- AWS Cloud group -->
    <rect x="4" y="4" width="826" height="422" fill="none" stroke="var(--slate)" stroke-width="2" />
    <image href="/aws-icons/AWSCloudlogo.svg" x="4" y="4" width="30" height="30" />
    <text x="42" y="25" font-weight="700" style="font-size: 16px">AWS Cloud (eu-west-1)</text>

    <!-- the schedule -->
    <g class="anim-fade">
      <rect v-if="s === 0" x="280" y="20" width="40" height="40" rx="6" fill="var(--tint-pink)" />
      <image href="/aws-icons/AmazonEventBridgeScheduler.svg" x="282" y="22" width="36" height="36" />
      <text x="328" y="36" font-weight="700" style="font-size: 15px">Amazon EventBridge Scheduler</text>
      <text x="328" y="54" font-weight="600" style="font-size: 14px; fill: var(--muted)">03:00 and 12:00 UTC, 1 schedule per source</text>
    </g>
    <AEdge d="M300,60 L300,70" kind="x" dashed :hi="0" />

    <!-- 1 ImportSource execution -->
    <rect x="20" y="72" width="560" height="318" rx="10" fill="none" stroke="var(--exec)" stroke-width="2" stroke-dasharray="8 5" />
    <image href="/aws-icons/AWSStepFunctions.svg" x="30" y="78" width="26" height="26" />
    <text x="64" y="96" font-weight="700" style="font-size: 15px">AWS Step Functions: ImportSource execution<tspan font-weight="600" style="fill: var(--muted)">, source = confluence</tspan></text>

    <!-- row 1: take the Source lock, or skip -->
    <AStateNode :x="110" :y="148" :w="160" label="AcquireImport" icon="AWSLambda" :hi="1" />
    <AEdge d="M190,148 L208,148" kind="x" dashed />
    <ANode :x="260" :y="148" :w="100" :h="40" label="Acquired?" kind="x" :size="15" :hi="1" />
    <AEdge d="M310,148 L343,148" kind="x" dashed label="no" :lx="326" :ly="140" :size="14" />
    <ANode :x="395" :y="148" :w="100" :h="40" label="Skipped" kind="x" :size="15" :hi="1" />
    <text x="453" y="153" font-weight="600" style="font-size: 13px; fill: var(--muted)">lock held: no email</text>
    <AEdge d="M260,168 L260,202" kind="x" dashed label="yes" :lx="268" :ly="190" anchor="start" :size="14" />
    <AEdge d="M150,128 L150,112 L643,112" kind="x" dashed :hi="1" :flow="1" label="conditional put" :lx="520" :ly="128" :size="14" />
    <AToken d="M150,128 L150,112 L330,112" :at="1" :until="2" label="lock: import#run" kind="x" :size="14" />

    <!-- row 2: the Distributed Map, 1 child execution per configured space -->
    <rect x="34" y="204" width="532" height="120" rx="8" fill="none" stroke="var(--exec)" :stroke-width="s === 2 ? 3.5 : 1.5" class="anim-fade" />
    <text x="46" y="222" font-weight="700" style="font-size: 15px">ImportProjectsOrSpaces</text>
    <text x="46" y="240" font-weight="600" style="font-size: 14px; fill: var(--muted)">Distributed Map: 1 child execution per space, in parallel up to a setting</text>
    <rect v-for="k in [2, 1]" :key="k" :x="46 + 6 * k" :y="250 + 6 * k" width="380" height="56" rx="8" fill="var(--card)"
      stroke="var(--exec)" stroke-width="1.5" stroke-dasharray="6 4" />
    <rect x="46" y="250" width="380" height="56" rx="8" fill="var(--card)" stroke="var(--exec)" :stroke-width="s === 2 ? 3 : 1.5" stroke-dasharray="6 4" class="anim-fade" />
    <text x="56" y="283" font-weight="700" style="font-size: 14px">PAY</text>
    <AStateNode :x="158" :y="278" :w="136" :h="32" label="ImportBatch" icon="AWSLambda" :size="14" :hi="[3, 4]" />
    <AEdge d="M226,272 L263,272" kind="x" dashed :hi="3" />
    <AEdge d="M263,286 L228,286" kind="x" dashed :hi="3" />
    <ANode :x="340" :y="278" :w="150" :h="32" label="WaitForRetryAfter" kind="x" :size="14" :hi="3" />
    <text x="450" y="270" font-weight="600" style="font-size: 14px; fill: var(--muted)">+ OPS, ENG</text>
    <AToken d="M250,204 L80,283" :at="2" :until="3" label="PAY space" kind="p" :size="14" vanish />

    <!-- row 3: after the Map -->
    <AEdge d="M126,324 L126,334" kind="x" dashed />
    <AStateNode :x="126" :y="358" :w="200" :h="44" label="CleanupRemovedContent" sub="cleanup Lambda" icon="AWSLambda" :size="13" :hi="5" />
    <AEdge d="M226,358 L236,358" kind="x" dashed />
    <ANode :x="296" :y="358" :w="116" :h="44" label="ImportResult?" kind="x" :size="15" :hi="5" />
    <AEdge d="M354,358 L372,358" kind="x" dashed />
    <AStateNode :x="462" :y="358" :w="176" :h="44" label="SendIndexRequest" sub="then RequestSent" icon="AmazonSimpleQueueService" :size="14" :hi="6" />
    <AEdge d="M550,358 L643,358" kind="x" dashed :hi="6" :flow="6" label="1 request" :lx="600" :ly="350" :size="14" />
    <AToken d="M550,358 L645,358" :at="6" label="5 keys, no documents" kind="x" :size="14" vanish />

    <!-- the importer: invoked by ImportBatch, reads the token and the changed pages, writes S3 -->
    <AEdge d="M426,296 L735,296 L735,222 L751,222" kind="x" dashed :hi="3" :flow="3" label="invoke" :lx="610" :ly="314" :size="14" />
    <AEdge d="M687,210 L751,210" kind="p" :hi="3" :flow="3" />
    <AEdge d="M842,210 L799,210" kind="p" :hi="3" :flow="3" />
    <AEdge d="M775,232 L775,294" kind="p" :hi="4" :flow="4" />
    <AToken d="M898,210 L775,210 L775,300" :at="4" :until="5" label="page + metadata file" kind="p" :size="14" vanish />

    <!-- AWS resources -->
    <g v-for="r in res" :key="r.id">
      <rect v-if="isHi(s, r.hi)" :x="r.x - 24" :y="r.y - 24" width="48" height="48" rx="7" fill="var(--tint-pink)" class="anim-fade" />
      <image :href="`/aws-icons/${r.icon}.svg`" :x="r.x - 20" :y="r.y - 20" width="40" height="40" />
      <text v-for="(t, i) in r.name" :key="i" :x="lx(r)" :y="nameY(r, i)" :text-anchor="anchor(r)" font-weight="700"
        :style="`font-size: 15px; ${halo}`">{{ t }}</text>
      <text :x="lx(r)" :y="subY(r)" :text-anchor="anchor(r)" font-weight="600" :style="`font-size: 14px; fill: var(--muted); ${halo}`">{{ r.sub }}</text>
    </g>
    <text x="720" y="202" text-anchor="middle" font-weight="600" :style="`font-size: 13px; fill: var(--muted); ${halo}`">read</text>

    <!-- outside AWS -->
    <rect x="842" y="182" width="112" height="56" rx="8" fill="var(--card)" stroke="var(--slate)" stroke-width="2" stroke-dasharray="6 4"
      :class="{ lit: isHi(s, range(3, 4)) }" />
    <text x="898" y="206" text-anchor="middle" font-weight="700" style="font-size: 15px">Confluence</text>
    <text x="898" y="224" text-anchor="middle" font-weight="600" style="font-size: 14px; fill: var(--muted)">changed pages</text>

    <!-- legend -->
    <g style="font-size: 13px" font-weight="600">
      <line x1="842" y1="340" x2="874" y2="340" stroke="var(--slate)" stroke-width="2" marker-end="url(#anim-arrow)" />
      <text x="880" y="345">data</text>
      <line x1="842" y1="364" x2="874" y2="364" stroke="var(--slate)" stroke-width="2" stroke-dasharray="6 4" marker-end="url(#anim-arrow)" />
      <text x="880" y="369">control</text>
      <rect x="842" y="384" width="32" height="20" rx="4" fill="none" stroke="var(--exec)" stroke-width="2" stroke-dasharray="6 4" />
      <text x="880" y="399">execution</text>
    </g>
  </AnimStage>
</template>

<style>
/* AWS pink marks an execution, as in docs/assets/diagrams/sync-import.svg. */
.import-aws { --exec: #c2185b; --tint-pink: #fde7f1; }
html.dark .import-aws { --exec: #f48fb8; --tint-pink: #3a1426; }
.import-aws .lit { stroke-width: 4; }
</style>
