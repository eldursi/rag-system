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
// COST: every case is a real /query. The golden set is 9 cases against an org-wide daily cap that
// defaults to TEN, so one run can consume most of the day - and once the cap is gone the remaining
// cases come back 429, which this script must NOT score as a retrieval regression (see below).
//
// Usage:  RAG_BASE_URL=".../prod/" node eval/run_live_eval.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const BAR = Number(process.env.EVAL_BAR ?? '0.8'); // overall pass-rate floor

// The guard below used to read `(env ?? '').replace(/\/?$/, '/')` and test the RESULT: replacing on
// the empty string yields '/', which is truthy, so it could never fire. Running with no environment
// variable printed no usage at all - it reached fetch('/query') and died with "Failed to parse URL".
// The identical defect was found and fixed in scripts/smoke.mjs; it lived on here. Validate the RAW
// value, then parse.
const rawBase = (process.env.RAG_BASE_URL ?? '').trim();
if (!rawBase) {
  console.error('RAG_BASE_URL is required (the /query REST API base, e.g. https://xxxx.execute-api.eu-west-1.amazonaws.com/prod/)');
  process.exit(2);
}
let base;
try {
  base = new URL(rawBase).toString().replace(/\/?$/, '/');
} catch {
  console.error(`RAG_BASE_URL is not a valid URL: ${rawBase}`);
  process.exit(2);
}

// An eval run that can hang is not a regression signal. The server's own budget is 25s (Lambda)
// behind a 29s API Gateway cap, so 35s means "the server has definitively stopped".
const REQUEST_TIMEOUT_MS = 35_000;

// A transport/authorisation/budget failure is NOT an answer-quality result. Scoring a 403 or a 429
// as "expected source not cited" would record an outage as a retrieval regression - a number that
// then gets believed. These cases are counted separately and make the run inconclusive.
function diagnose(status) {
  if (status === 0) return 'no response - network, DNS, or the request timed out';
  if (status === 403) return 'your IP is not in the API allowlist (ADR-0009)';
  if (status === 429) return 'the org-wide DAILY CAP is exhausted, or the kill switch is engaged';
  if (status === 503) return 'answering is PAUSED: the freshness gate is closed (stale watermark or an operator pause)';
  if (status >= 500) return 'a backend failure - check the query Lambda logs and the traceId';
  return `unexpected HTTP ${status}`;
}

const HERE = fileURLToPath(new URL('.', import.meta.url));
const golden = JSON.parse(readFileSync(HERE + 'golden_set.json', 'utf8'));

let pass = 0;
let inconclusive = 0;
const byCat = {};
for (const c of golden.cases) {
  let res;
  try {
    res = await fetch(base + 'query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: c.query, idempotencyKey: `live-eval-${c.id}-${Date.now()}` }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    inconclusive += 1;
    console.log(`SKIP  [${c.category}] ${c.id}: ${diagnose(0)} (${err?.name ?? 'error'})`);
    continue;
  }
  if (!res.ok) {
    // Not a quality result. Counted as inconclusive so it can never look like a passing or a
    // failing ANSWER - the run reports it separately and refuses to publish a rate.
    inconclusive += 1;
    console.log(`SKIP  [${c.category}] ${c.id}: HTTP ${res.status} - ${diagnose(res.status)}`);
    continue;
  }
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

// Scored = the cases that actually produced an answer. Dividing by the full case count would let
// an outage read as a low score; dividing by the scored count would let ONE answered case read as
// 100%. So an inconclusive run publishes no rate at all and exits non-zero.
const scored = golden.cases.length - inconclusive;
if (inconclusive > 0) {
  console.log(`\nINCONCLUSIVE: ${inconclusive}/${golden.cases.length} case(s) never produced an answer.`);
  console.log('A 403/429/503/timeout is an access, budget, pause or transport result - not answer quality.');
  console.log(`Scored ${pass}/${scored}; no overall rate is published for a partial run.`);
  process.exit(2);
}
const rate = pass / scored;
console.log(`\nOVERALL: ${pass}/${scored} (${Math.round(100 * rate)}%)  bar=${Math.round(100 * BAR)}%`);
process.exit(rate >= BAR ? 0 : 1);
