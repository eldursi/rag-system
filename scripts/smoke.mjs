// Smoke test for a DEPLOYED rag-system /query endpoint. Hits the live REST API and asserts the
// end-to-end contract: the UI console serves, a grounded question returns a cited answer, an
// out-of-corpus question is honestly refused, and a request without an idempotency key is rejected.
// Node stdlib only (no deps), matching the ingestion package's zero-dependency ethos.
//
// Usage:  RAG_BASE_URL="https://<api-id>.execute-api.eu-west-1.amazonaws.com/prod/" node scripts/smoke.mjs
// The caller's IP must be in the API's allowlist (ADR-0009) or every request 403s.
// Exits non-zero on the first failed assertion so it can gate a deploy (like project-agent's ST-0,
// but rag-system's own contract - grounded/refusal/response-v2, not project-agent's endpoints).

const base = (process.env.RAG_BASE_URL ?? '').replace(/\/?$/, '/');
if (!base) {
  console.error('RAG_BASE_URL is required (the /query REST API base, e.g. https://xxxx.execute-api.eu-west-1.amazonaws.com/prod/)');
  process.exit(2);
}
const queryUrl = base + 'query';

// A question the seed corpus can answer, and one it cannot. Keep the grounded one aligned with
// sample-corpus/ so the smoke test stays meaningful as the corpus evolves.
const GROUNDED_Q = 'What is the incident response process and who owns it?';
const OUT_OF_CORPUS_Q = 'What is the capital of France?';

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
  if (!ok) failures += 1;
}

async function post(text, idempotencyKey) {
  const res = await fetch(queryUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(idempotencyKey === undefined ? { text } : { text, idempotencyKey }),
  });
  let body = {};
  try {
    body = await res.json();
  } catch {
    /* non-JSON body (e.g. a 403 from the allowlist) - leave body empty */
  }
  return { status: res.status, body };
}

const runId = `smoke-${Date.now()}`;

// 1. UI console serves behind the allowlist.
const ui = await fetch(base);
check('GET / (query console) returns 200', ui.status === 200, `status=${ui.status}`);

// 2. Grounded question -> cited answer, not refused, with the response v2 envelope.
const grounded = await post(GROUNDED_Q, `${runId}-grounded`);
check('grounded /query returns 200', grounded.status === 200, `status=${grounded.status}`);
check('grounded answer is NOT refused', grounded.body.refused === false, `refused=${grounded.body.refused}`);
check('grounded answer has >=1 citation', Array.isArray(grounded.body.citations) && grounded.body.citations.length >= 1,
  `citations=${grounded.body.citations?.length}`);
check('response v2 envelope present (lane/latencyMs/traceId)',
  typeof grounded.body.lane === 'string' && typeof grounded.body.latencyMs === 'number' && typeof grounded.body.traceId === 'string',
  `lane=${grounded.body.lane} latencyMs=${grounded.body.latencyMs}`);

// 3. Out-of-corpus question -> honest refusal (ADR-0008 graceful refusal, not a wrong answer).
const refused = await post(OUT_OF_CORPUS_Q, `${runId}-refusal`);
check('out-of-corpus /query is honestly refused', refused.body.refused === true, `refused=${refused.body.refused}`);

// 4. Missing idempotency key -> 400 (the cost-cap guard requires it; invariant B1/ADR-0007).
const noKey = await post(GROUNDED_Q, undefined);
check('missing idempotency key -> 400', noKey.status === 400, `status=${noKey.status}`);

// 5. Feedback capture: a verdict on the grounded answer's traceId is accepted (eval harvesting).
if (typeof grounded.body.traceId === 'string') {
  const fb = await fetch(base + 'feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ traceId: grounded.body.traceId, verdict: 'up' }),
  });
  check('POST /feedback accepts a verdict (200)', fb.status === 200, `status=${fb.status}`);
}

console.log(`\n${failures === 0 ? 'SMOKE OK' : `SMOKE FAILED (${failures} check(s))`}`);
process.exit(failures === 0 ? 0 : 1);
