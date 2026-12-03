// Scores results.json from spike.py (ticket 82). Run from the repo root:
//   pnpm exec tsx .scratch/architecture-review-2026-11/spike-82/score.mts
// Checks first that the spike used the production prompt and that its Python marker parser agrees
// with parseCitationMarkers on every A answer. Then prints 1 table per approach.
import { readFileSync } from 'node:fs';
import { parseCitationMarkers } from '../../../src/implementations/bedrock/converse-generation.ts';

const here = new URL('.', import.meta.url).pathname;
const root = new URL('../../../', import.meta.url).pathname;

type Run = {
  outcome: string;
  raw?: string;
  cited: number[];
  usage?: { inputTokens: number; outputTokens: number };
  latencyMs?: number;
  wallMs?: number;
  parse?: string;
  unknown?: number[];
  blocks?: string[];
  grounding?: { grounded: boolean; scores: number[] };
};
type Result = { id: string; passages: { sourceUri: string }[]; a: Run; b: Run; error?: string };
type Case = { id: string; category: string; expectSource?: string; shouldRefuse?: boolean };

const results = JSON.parse(readFileSync(`${here}results.json`, 'utf8')) as Result[];
const cases = (JSON.parse(readFileSync(`${root}eval/evaluation_set.json`, 'utf8')) as { cases: Case[] }).cases;

// 1. The prompt in spike.py is the production SYSTEM_PROMPT.
const promptOf = (src: string, name: string): string => {
  const m = new RegExp(`${name} =\\s*\\(?([\\s\\S]*?)\\)?;?\\n(?:\\n|[A-Z#/])`).exec(src);
  if (!m) throw new Error(`no ${name}`);
  return [...m[1]!.matchAll(/'([^']*)'/g)].map((x) => x[1]).join('');
};
const ts = promptOf(readFileSync(`${root}src/implementations/bedrock/converse-generation.ts`, 'utf8'), 'const SYSTEM_PROMPT');
const py = promptOf(readFileSync(`${here}spike.py`, 'utf8'), 'SYSTEM_PROMPT');
console.log(`prompt check: ${ts === py ? 'PASS' : 'FAIL'} (SYSTEM_PROMPT in spike.py equals converse-generation.ts)`);

// 2. The Python parser agrees with parseCitationMarkers on every A answer.
let disagree = 0;
for (const r of results) {
  if (r.a.raw === undefined || r.a.outcome === 'input-blocked') continue;
  const p = parseCitationMarkers(r.a.raw, r.passages.length);
  const cited = p.kind === 'cited' ? [...new Set(p.citations.map((c) => c.marker - 1))] : [];
  if (p.kind !== r.a.parse || JSON.stringify(cited) !== JSON.stringify(r.a.cited)) {
    disagree++;
    console.log(`parser mismatch on ${r.id}: ts=${p.kind} py=${r.a.parse}`);
  }
}
console.log(`parser check: ${disagree === 0 ? 'PASS' : 'FAIL'} (${disagree} mismatches)`);

// The citation_hit rule of eval/scoring.py: a path-suffix match at a path boundary.
const hit = (expect: string, uris: string[]): boolean =>
  uris.some((u) => {
    const v = u.endsWith('/') ? u.slice(0, -1) : u;
    return v === expect || v.endsWith(`/${expect}`);
  });
const refused = (run: Run): boolean => run.outcome !== 'answered';
const pct = (xs: number[], q: number): number => {
  const s = [...xs].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]!;
};
const mean = (xs: number[]): number => Math.round(xs.reduce((x, y) => x + y, 0) / xs.length);

const rows: Record<string, string[]> = {};
const perCase: string[] = [];
for (const key of ['a', 'b'] as const) {
  let answerable = 0, recall = 0, refuseCases = 0, refuseOk = 0, unknown = 0, ungrounded = 0, refusedAnswerable = 0;
  const inTok: number[] = [], outTok: number[] = [], lat: number[] = [], wall: number[] = [];
  for (const c of cases) {
    const r = results.find((x) => x.id === c.id)!;
    const run = r[key];
    const uris = run.cited.map((i) => r.passages[i]!.sourceUri);
    if (run.outcome === 'unknown-marker') unknown++;
    if (run.outcome === 'ungrounded') ungrounded++;
    if (run.usage) { inTok.push(run.usage.inputTokens); outTok.push(run.usage.outputTokens); }
    if (run.latencyMs !== undefined) lat.push(run.latencyMs);
    if (run.wallMs !== undefined) wall.push(run.wallMs);
    if (c.shouldRefuse) {
      refuseCases++;
      if (refused(run)) refuseOk++;
    } else {
      answerable++;
      if (refused(run)) refusedAnswerable++;
      else if (hit(c.expectSource!, uris)) recall++;
    }
  }
  const tot = inTok.map((x, i) => x + outTok[i]!);
  rows[key] = [
    `${recall}/${answerable}`, `${refuseOk}/${refuseCases}`, `${refusedAnswerable}`, `${ungrounded}`, `${unknown}`,
    `${mean(inTok)}`, `${mean(outTok)}`, `${mean(tot)}`, `${pct(lat, 0.5)}`, `${pct(lat, 0.95)}`, `${pct(wall, 0.5)}`, `${pct(wall, 0.95)}`,
  ];
}
const labels = [
  'citation recall (expected source cited, answered)', 'refusal correctness (shouldRefuse refused)', 'answerable cases refused',
  'refused by grounding', 'unknown-marker refusals', 'input tokens, mean', 'output tokens, mean', 'input + output tokens, mean',
  'model latency p50 (ms, metrics.latencyMs)', 'model latency p95 (ms)', 'call latency p50 (ms, wall clock)', 'call latency p95 (ms)',
];
console.log('\n| Measure | A: [n] markers | B: native citations |\n|---|---|---|');
labels.forEach((l, i) => console.log(`| ${l} | ${rows.a![i]} | ${rows.b![i]} |`));

// Retrieval recall: the same for both, because both approaches read the same Passages.
const answerableCases = cases.filter((c) => !c.shouldRefuse);
const retrieved = answerableCases.filter((c) => hit(c.expectSource!, results.find((x) => x.id === c.id)!.passages.map((p) => p.sourceUri))).length;
console.log(`\nretrieval recall@12 (both): ${retrieved}/${answerableCases.length}`);

for (const c of cases) {
  const r = results.find((x) => x.id === c.id)!;
  const line = (run: Run): string => {
    const uris = run.cited.map((i) => r.passages[i]!.sourceUri);
    const h = c.shouldRefuse ? (refused(run) ? 'ok' : 'MISS') : refused(run) ? 'refused' : hit(c.expectSource!, uris) ? 'hit' : 'miss';
    return `${run.outcome}/${h} in=${run.usage?.inputTokens ?? '-'} out=${run.usage?.outputTokens ?? '-'} ${run.latencyMs ?? '-'}ms`;
  };
  perCase.push(`${c.id.padEnd(4)} A ${line(r.a).padEnd(42)} B ${line(r.b)}`);
}
console.log(`\n${perCase.join('\n')}`);
