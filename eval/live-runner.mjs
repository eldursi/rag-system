// The live evaluation runner (D-83): the ONLY evaluation path. It sends each golden case to the
// deployed /query API (router + RetrieveAndGenerate + Answer policy - what a user gets), then reads
// that request's audit record by traceId from CloudWatch Logs with IAM credentials. The retrieval
// trace lives only in the audit record (D-76); the public API never returns it.
//
// Per case it scores Citation recall (the expected source is cited) or Refusal correctness, and
// reports both per category against the bars. It also returns an observations document, which the
// offline scorer (`score.py`) re-scores, adds the LLM judge to, and gates on in CI.
//
// No file system, no process exit and no AWS SDK here: the CLI (`run_live_eval.mjs`) and the
// scheduled runner Lambda (`infra/lambdas/eval-runner`) supply those.

// An evaluation run that can hang is not a regression signal. The server's own budget is 25s
// (Lambda) behind a 29s API Gateway cap, so 35s means "the server has definitively stopped".
export const REQUEST_TIMEOUT_MS = 35_000;

// A transport/authorisation/budget failure is NOT an answer-quality result. Scoring a 403 or a 429
// as "expected source not cited" would record an outage as a retrieval regression - a number that
// then gets believed. These cases are counted separately and make the run inconclusive.
export function diagnose(status) {
  if (status === 0) return 'no response - network, DNS, or the request timed out';
  if (status === 403) return 'the API refused the request (access denied)';
  if (status === 429) return 'the org-wide DAILY CAP is exhausted, or the kill switch is engaged';
  if (status === 503) return 'answering is PAUSED: an operator pause is set (503 freshness/paused; a stale index still answers, D-75)';
  if (status >= 500) return 'a backend failure - check the query Lambda logs and the traceId';
  return `unexpected HTTP ${status}`;
}

// Citation recall: the expected source (a path suffix) appears among the cited URIs.
function cites(body, expectSource) {
  return (body.citations || []).some((x) => (x.sourceUri || '').replace(/\/$/, '').endsWith(expectSource));
}

/**
 * Reads one audit record by traceId through a CloudWatch Logs `FilterLogEvents` call supplied by
 * the caller (`filterLogEvents(params) -> { events }`). Records land a few seconds after the
 * response, so a miss is retried before it is reported as missing.
 */
export function cloudWatchAuditReader(filterLogEvents, logGroupName, { startTime, attempts = 4, delayMs = 2_000 } = {}) {
  return async (traceId) => {
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const out = await filterLogEvents({
        logGroupName,
        startTime,
        filterPattern: `{ $.traceId = "${traceId}" }`,
        limit: 1,
      });
      const message = out?.events?.[0]?.message;
      if (message) return JSON.parse(message);
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    return null;
  };
}

/**
 * Runs the golden cases through /query. `bars` maps category -> minimum pass rate; a category
 * without a numeric bar is reported but does not gate. Returns the exit code the CLI uses:
 * 0 every barred category meets its bar, 1 below bar (measured), 2 inconclusive (not measured).
 */
export async function runLiveEval({
  baseUrl,
  cases,
  bars,
  readAuditRecord,
  fetchImpl = fetch,
  log = console.log,
  timeoutMs = REQUEST_TIMEOUT_MS,
}) {
  const observations = [];
  const byCat = {};
  let inconclusive = 0;
  for (const c of cases) {
    let res;
    try {
      res = await fetchImpl(baseUrl + 'query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: c.query, idempotencyKey: `live-eval-${c.id}-${Date.now()}` }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      inconclusive += 1;
      observations.push({ id: c.id, httpStatus: 0 });
      log(`SKIP  [${c.category}] ${c.id}: ${diagnose(0)} (${err?.name ?? 'error'})`);
      continue;
    }
    if (!res.ok) {
      // Not a quality result. Counted as inconclusive so it can never look like a passing or a
      // failing ANSWER - the run reports it separately and refuses to publish a rate.
      inconclusive += 1;
      observations.push({ id: c.id, httpStatus: res.status });
      log(`SKIP  [${c.category}] ${c.id}: HTTP ${res.status} - ${diagnose(res.status)}`);
      continue;
    }
    const b = await res.json().catch(() => ({}));
    let why;
    if (c.shouldRefuse) {
      why = b.refused === true ? '' : 'expected refusal, got an answer';
    } else if (b.refused) {
      why = 'refused an answerable question';
    } else {
      why = cites(b, c.expectSource) ? '' : `expected source ${c.expectSource} not cited`;
    }
    observations.push({
      id: c.id,
      httpStatus: res.status,
      traceId: b.traceId ?? null,
      refused: b.refused === true,
      answer: b.answer ?? '',
      citations: (b.citations || []).map((x) => ({ sourceUri: x.sourceUri ?? null, snippet: x.snippet ?? '' })),
      auditRecord: null,
    });
    const ok = why === '';
    byCat[c.category] ??= { p: 0, t: 0 };
    byCat[c.category].t += 1;
    if (ok) byCat[c.category].p += 1;
    log(`${ok ? 'PASS' : 'FAIL'}  [${c.category}] ${c.id}: ${c.query.slice(0, 55)}${ok ? '' : '  <- ' + why}`);
  }

  // The audit record carries the retrieval trace (keys, scores where available, cited flags), so
  // retrieval recall@k on the Converse path (ticket 16) is computed from it without a runner change.
  if (readAuditRecord) {
    let missing = 0;
    for (const o of observations) {
      if (!o.traceId) continue;
      o.auditRecord = await readAuditRecord(o.traceId);
      if (!o.auditRecord) missing += 1;
    }
    log(`\nAUDIT RECORDS: read ${observations.filter((o) => o.auditRecord).length}, not found ${missing}`);
  } else {
    log('\nAUDIT RECORDS: not read (no audit log group configured) - the retrieval trace is unavailable');
  }

  log('\nBY CATEGORY (Citation recall for answerable cases, Refusal correctness for refusal cases):');
  let belowBar = false;
  for (const [k, v] of Object.entries(byCat)) {
    const bar = typeof bars?.[k] === 'number' ? bars[k] : undefined;
    const below = bar !== undefined && v.p / v.t < bar;
    if (below) belowBar = true;
    log(`  ${k}: ${v.p}/${v.t}  bar=${bar ?? '-'}${below ? '  BELOW BAR' : ''}`);
  }

  // An inconclusive run publishes no rate at all: dividing by the full case count would let an
  // outage read as a low score; dividing by the scored count would let ONE answered case read as 100%.
  const document = { version: 1, cases: observations };
  if (inconclusive > 0) {
    log(`\nINCONCLUSIVE: ${inconclusive}/${cases.length} case(s) never produced an answer.`);
    log('A 403/429/503/timeout is an access, budget, pause or transport result - not answer quality.');
    log(`Scored ${cases.length - inconclusive}/${cases.length}; no overall rate is published for a partial run.`);
    return { exitCode: 2, observations: document };
  }
  const pass = Object.values(byCat).reduce((n, v) => n + v.p, 0);
  log(`\nOVERALL: ${pass}/${cases.length}  GATE: ${belowBar ? 'FAILED (a category is below its bar)' : 'PASSED'}`);
  return { exitCode: belowBar ? 1 : 0, observations: document };
}
