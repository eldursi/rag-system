// Smoke test for a DEPLOYED rag-system /query endpoint. Hits the live REST API and asserts the
// end-to-end contract: the UI console serves, a grounded question returns a cited answer, an
// out-of-corpus question is honestly refused, and a request without an idempotency key is rejected.
// Node stdlib only (no deps), matching the ingestion package's zero-dependency ethos.
//
// Usage:  RAG_BASE_URL="https://<api-id>.execute-api.eu-west-1.amazonaws.com/prod/" node scripts/smoke.mjs
// The API is public (ADR-0019), so no source-IP setup is needed. A 403 means something in front of it refuses you.
// Exits non-zero when ANY check fails, so it can gate a deploy (like project-agent's ST-0, but
// rag-system's own contract - grounded/refusal/response-v2, not project-agent's endpoints).
// It does NOT stop at the first failure: every check runs, and the summary line reports the count -
// `SMOKE FAILED (3 check(s))`. That is deliberate. This runs straight after `cdk deploy`, where the
// realistic faults arrive together (a forgotten `modelArn` 502s every lane; a wrong
// base URL 404s every lane), and learning all of them in one run beats fixing one, waiting
// for another deploy, and discovering the next. So a count of 1 means exactly one check failed -
// not that the run stopped early with more behind it.

// Validate the RAW value, not the normalised one. This guard used to test `base` after
// `.replace(/\/?$/, '/')` - and that expression turns '' into '/', which is TRUTHY, so the guard
// could never fire. Running the script with no environment variable printed no usage at all: it
// reached `fetch('/query')` and died with "TypeError: Failed to parse URL from /" and a stack
// trace. On the first thing anyone runs against a new deployment.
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
const queryUrl = base + 'query';

// A deploy gate that can hang is not a gate. Every request is bounded; the server's own budget is
// 25s (Lambda) behind a 29s API Gateway cap, so 35s is "the server has definitively stopped".
const REQUEST_TIMEOUT_MS = 35_000;

// GUARDED ATTEMPTS THIS RUN. Each one consumes a unit of the org-wide daily cap, which defaults to
// TEN - so a single smoke run costs ~20% of the day's allowance, and a few debug runs exhaust it.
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
  // A request WITH a key reaches the router and is charged; one without is rejected at the edge
  // before the cost guard, so it costs nothing.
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
function diagnose(status) {
  if (status === 0) return 'no response - network, DNS, or the request timed out';
  if (status === 403) return 'the API refused the request (access denied) - check what sits in front of it - not a deploy failure';
  if (status === 429) return 'the org-wide DAILY CAP is exhausted, or the kill switch is engaged - not a deploy failure';
  if (status === 503) return 'answering is PAUSED: the freshness gate is closed (stale/unknown watermark, or an operator pause) - not a deploy failure';
  if (status === 502) return 'a backend failure - check the query Lambda logs and the traceId';
  return '';
}

const runId = `smoke-${Date.now()}`;

// Self-describing output: which questions this run actually used. Without it a FAIL on the grounded
// check gives no hint that the question, not the deployment, may be the thing that is wrong.
console.log(`Grounded question:      ${GROUNDED_Q}`);
console.log(`Out-of-corpus question: ${OUT_OF_CORPUS_Q}\n`);

// 1. UI console serves.
const ui = await fetch(base);
check('GET / (query console) returns 200', ui.status === 200, `status=${ui.status}${diagnose(ui.status) ? ` - ${diagnose(ui.status)}` : ''}`);

// 2. Grounded question -> cited answer, not refused, with the response v2 envelope.
const grounded = await post(GROUNDED_Q, `${runId}-grounded`);
check('grounded /query returns 200', grounded.status === 200,
  `status=${grounded.status}${grounded.transportError ? ` - ${grounded.transportError}` : ''}${diagnose(grounded.status) ? ` - ${diagnose(grounded.status)}` : ''}`);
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

// 3. Out-of-corpus question -> honest refusal (ADR-0008 graceful refusal, not a wrong answer).
const refused = await post(OUT_OF_CORPUS_Q, `${runId}-refusal`);
check('out-of-corpus /query is honestly refused', refused.body.refused === true,
  `refused=${refused.body.refused} status=${refused.status}${diagnose(refused.status) ? ` - ${diagnose(refused.status)}` : ''}`);

// 4. Missing idempotency key -> 400 (the cost-cap guard requires it; invariant B1/ADR-0007).
const noKey = await post(GROUNDED_Q, undefined);
check('missing idempotency key -> 400', noKey.status === 400, `status=${noKey.status}${diagnose(noKey.status) ? ` - ${diagnose(noKey.status)}` : ''}`);

// 5. Feedback capture: a verdict on the grounded answer's traceId is accepted (eval harvesting).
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
    `status=${fb.status}${fb.err ? ` - ${fb.err}` : ''}${diagnose(fb.status) ? ` - ${diagnose(fb.status)}` : ''}`);
} else {
  // Announced rather than silently omitted: a run that quietly prints one fewer line reads as a
  // pass with less detail, when it is actually an untested contract.
  console.log('SKIP  POST /feedback accepts a verdict - no traceId, because the grounded query did not succeed');
  skipped += 1;
}

// Always print what this run COST, pass or fail. The daily cap defaults to ten, so a couple of
// debug runs can exhaust it - and the next failure then looks like a broken deployment rather
// than a spent budget.
console.log(`\nGuarded attempts consumed by this run: ${guardedAttempts} (org-wide daily cap defaults to 10)`);
if (skipped > 0) console.log(`Checks skipped: ${skipped}`);
console.log(failures === 0 ? 'SMOKE OK' : `SMOKE FAILED (${failures} check(s))`);
process.exit(failures === 0 ? 0 : 1);
