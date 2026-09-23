// LIVE end-to-end eval: runs the golden set against a DEPLOYED /query endpoint (the real user path
// - router + RetrieveAndGenerate + grounding + AnswerPolicy), not just Retrieve. Complements
// run_eval.py (boto3, retrieval-only scoring): this scores what a user actually gets back.
//
// Scores three deterministic signals per case (the LLM-judge answer-quality layer is still parked -
// ADR-0002 / Epic E): retrieval (expectSource cited), refusal (refused matches shouldRefuse),
// and a keyword hook (expectAnswerContains). Exits non-zero if overall pass-rate < BAR as a useful
// starter regression signal. It cannot gate deployment or P8b general use: its sample cases and
// bar are uncalibrated and it has no LLM-judge/human-calibration evidence. Node stdlib only; run
// from an ALLOWLISTED IP.
//
// Usage:  RAG_BASE_URL=".../prod/" node eval/run_live_eval.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BAR = Number(process.env.EVAL_BAR ?? '0.8'); // overall pass-rate floor
const base = (process.env.RAG_BASE_URL ?? '').replace(/\/?$/, '/');
if (!base) {
  console.error('RAG_BASE_URL is required (the /query REST API base)');
  process.exit(2);
}
const HERE = fileURLToPath(new URL('.', import.meta.url));
const golden = JSON.parse(readFileSync(HERE + 'golden_set.json', 'utf8'));

let pass = 0;
const byCat = {};
for (const c of golden.cases) {
  const res = await fetch(base + 'query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: c.query, idempotencyKey: `live-eval-${c.id}-${Date.now()}` }),
  });
  const b = await res.json().catch(() => ({}));
  const why = [];
  if (c.shouldRefuse) {
    if (b.refused !== true) why.push('expected refusal, got an answer');
  } else {
    if (b.refused) why.push('refused an answerable question');
    if (c.expectSource && !(b.citations || []).some((x) => (x.sourceUri || '').endsWith(c.expectSource))) {
      why.push(`expected source ${c.expectSource} not cited`);
    }
    if (c.expectAnswerContains && !(b.answer || '').toLowerCase().includes(c.expectAnswerContains.toLowerCase())) {
      why.push(`answer missing "${c.expectAnswerContains}"`);
    }
  }
  const ok = why.length === 0;
  byCat[c.category] ??= { p: 0, t: 0 };
  byCat[c.category].t += 1;
  if (ok) {
    pass += 1;
    byCat[c.category].p += 1;
  }
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${c.category}] ${c.id}: ${c.query.slice(0, 55)}${ok ? '' : '  <- ' + why.join('; ')}`);
}

console.log('\nBY CATEGORY:');
for (const [k, v] of Object.entries(byCat)) console.log(`  ${k}: ${v.p}/${v.t}`);
const rate = pass / golden.cases.length;
console.log(`\nOVERALL: ${pass}/${golden.cases.length} (${Math.round(100 * rate)}%)  bar=${Math.round(100 * BAR)}%`);
process.exit(rate >= BAR ? 0 : 1);
