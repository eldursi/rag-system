// Smoke test for a DEPLOYED rag-system /query endpoint: a grounded question returns a cited answer,
// an out-of-corpus question is refused, and a request without an idempotency key is rejected. The
// dev-only GET / console is not probed (D-51). Node stdlib only.
// Usage:  RAG_BASE_URL="https://<api-id>.execute-api.eu-west-1.amazonaws.com/prod/" node scripts/smoke.mjs
// This script works against API mode `none` only (ADR-0019); in `secret-header` mode it gets 403 (ADR-0020).
// The API is public in that mode. Exits non-zero when ANY check fails, and runs every check before it
// exits: the faults after a deploy arrive together, so the summary counts all of them.
// The base-URL check, the request timeout and the status diagnosis are shared with the live eval
// runner: 1 copy, in eval/live-runner.mjs.
import { diagnose as diagnoseStatus, parseBaseUrl, REQUEST_TIMEOUT_MS } from '../eval/live-runner.mjs';

const { baseUrl: base, error } = parseBaseUrl(process.env.RAG_BASE_URL);
if (error) {
  console.error(error);
  process.exit(2);
}
const queryUrl = base + 'query';

// GUARDED ATTEMPTS THIS RUN. Each one consumes a unit of the org-wide daily cap, which defaults to
// 40 (D-177) - so a single smoke run costs 5% of the day's allowance, and debug runs add up.
// When that happens /query starts returning 429 and the smoke test fails in a way that looks like
// a broken deployment. Counting and printing it is the difference between "the deploy is fine,
// you spent the budget" and an hour of misdirected debugging.
let guardedAttempts = 0;

// A question the seed corpus can answer, and one it cannot. The defaults match sample-corpus/
// (runbooks/incident-response.md), so they stay meaningful in dev as the corpus evolves.
//
// OVERRIDE THEM FOR A REAL DEPLOYMENT. The seed corpus is dev-only by construction: `seedSampleCorpus`
// requires BOTH a DESTROY removal policy AND zero configured projects, and production has neither -
// so a production deploy never contains incident-response.md. Left hard-coded, the first production
// smoke run reports three FAILures (200 / not-refused / citations) for a question the real corpus was
// never asked to answer. That was the one "the system is working and telling you something" case this
// script did not name, which is exactly the misdirected-debugging hour the diagnose() table exists to
// prevent.
const GROUNDED_Q = process.env.RAG_SMOKE_GROUNDED_Q?.trim() || 'What is the incident response process and who owns it?';
const OUT_OF_CORPUS_Q = process.env.RAG_SMOKE_OUT_OF_CORPUS_Q?.trim() || 'What is the capital of France?';

let failures = 0;
let skipped = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
  if (!ok) failures += 1;
}

async function post(text, idempotencyKey) {
  // A request WITH a key reaches the router and is charged; the query Lambda rejects one without
  // a key before the cost guard, so it costs nothing.
  if (idempotencyKey !== undefined) guardedAttempts += 1;
  let res;
  try {
    res = await fetch(queryUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(idempotencyKey === undefined ? { text } : { text, idempotencyKey }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    return { status: 0, body: {}, transportError: error instanceof Error ? error.message : String(error) };
  }
  let body = {};
  try {
    body = await res.json();
  } catch {
    /* non-JSON body (e.g. a 403 from a gateway) - leave body empty */
  }
  return { status: res.status, body };
}

// Some non-200s mean "the system is working and telling you something", not "the deploy is
// broken". Saying which is the whole value of a smoke test you run while tired.
function diagnose({ status, body }) {
  const text = diagnoseStatus(status, body?.kind);
  return [403, 429, 503].includes(status) ? `${text} - not a deploy failure` : text;
}

const runId = `smoke-${Date.now()}`;

// Self-describing output: which questions this run actually used. Without it a FAIL on the grounded
// check gives no hint that the question, not the deployment, may be the thing that is wrong.
console.log(`Grounded question:      ${GROUNDED_Q}`);
console.log(`Out-of-corpus question: ${OUT_OF_CORPUS_Q}\n`);

// 1. Grounded question -> cited answer, not refused, with the response v2 envelope.
const grounded = await post(GROUNDED_Q, `${runId}-grounded`);
check('grounded /query returns 200', grounded.status === 200,
  `status=${grounded.status}${grounded.transportError ? ` - ${grounded.transportError}` : ''}${diagnose(grounded) ? ` - ${diagnose(grounded)}` : ''}`);
// A refusal here is the system WORKING: it reached the model, applied the grounding gate and
// declined. That is a corpus mismatch, not a broken deployment, and saying so is the difference
// between changing one environment variable and redeploying in search of a fault that isn't there.
const answeredAndRefused = grounded.status === 200 && grounded.body.refused === true;
check('grounded answer is NOT refused', grounded.body.refused === false,
  `refused=${grounded.body.refused}${answeredAndRefused
    ? ' - the endpoint ANSWERED and chose to refuse, so the deploy works: the corpus most likely cannot answer this question.'
      + ' Set RAG_SMOKE_GROUNDED_Q to something your corpus covers (the default suits the DEV seed corpus only). Not a deploy failure.'
    : ''}`);
check('grounded answer has >=1 citation', Array.isArray(grounded.body.citations) && grounded.body.citations.length >= 1,
  `citations=${grounded.body.citations?.length}`);
check('response v2 envelope present (lane/latencyMs/traceId)',
  typeof grounded.body.lane === 'string' && typeof grounded.body.latencyMs === 'number' && typeof grounded.body.traceId === 'string',
  `lane=${grounded.body.lane} latencyMs=${grounded.body.latencyMs}`);

// 2. Out-of-corpus question -> honest refusal (ADR-0008 graceful refusal, not a wrong answer).
const refused = await post(OUT_OF_CORPUS_Q, `${runId}-refusal`);
check('out-of-corpus /query is honestly refused', refused.body.refused === true,
  `refused=${refused.body.refused} status=${refused.status}${diagnose(refused) ? ` - ${diagnose(refused)}` : ''}`);

// 3. Missing idempotency key -> 400. The query Lambda requires the key as caller correlation for the
//    audit record, and rejects a request without it before the cost guard (ADR-0007).
const noKey = await post(GROUNDED_Q, undefined);
check('missing idempotency key -> 400', noKey.status === 400, `status=${noKey.status}${diagnose(noKey) ? ` - ${diagnose(noKey)}` : ''}`);

// 4. Feedback capture: a verdict on the grounded answer's traceId is accepted (eval harvesting).
if (typeof grounded.body.traceId === 'string') {
  let fb;
  try {
    fb = await fetch(base + 'feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ traceId: grounded.body.traceId, verdict: 'up' }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    fb = { status: 0, err: error instanceof Error ? error.message : String(error) };
  }
  check('POST /feedback accepts a verdict (200)', fb.status === 200,
    `status=${fb.status}${fb.err ? ` - ${fb.err}` : ''}${diagnose(fb) ? ` - ${diagnose(fb)}` : ''}`);
} else {
  // Announced rather than silently omitted: a run that quietly prints one fewer line reads as a
  // pass with less detail, when it is actually an untested contract.
  console.log('SKIP  POST /feedback accepts a verdict - no traceId, because the grounded query did not succeed');
  skipped += 1;
}

// Always print what this run COST, pass or fail. The daily cap defaults to 40 (D-177), so debug
// runs can exhaust it - and the next failure then looks like a broken deployment rather than a
// spent budget.
console.log(`\nGuarded attempts consumed by this run: ${guardedAttempts} (org-wide daily cap defaults to 40)`);
if (skipped > 0) console.log(`Checks skipped: ${skipped}`);
console.log(failures === 0 ? 'SMOKE OK' : `SMOKE FAILED (${failures} check(s))`);
process.exit(failures === 0 ? 0 : 1);
