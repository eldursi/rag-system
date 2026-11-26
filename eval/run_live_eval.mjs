// LIVE end-to-end evaluation CLI (D-83): runs the golden set against a DEPLOYED /query endpoint (the
// real user path - router + RetrieveAndGenerate + Answer policy). The runner itself is
// `live-runner.mjs`; the scheduled runner Lambda uses the same module.
//
// Reports Citation recall and Refusal correctness per category against `bars.json` and exits
// 0 (at bar), 1 (a category below its bar) or 2 (inconclusive or usage). With
// RAG_AUDIT_LOG_GROUP set it reads each request's audit record by traceId from CloudWatch Logs with
// the caller's IAM credentials (`logs:FilterLogEvents`). With EVAL_OBSERVATIONS_OUT set it writes
// the observations document for the offline scorer and LLM judge (`python3 score.py`).
//
// API mode: this runner works against mode `none` only; in `secret-header` it gets 403 (ADR-0020).
//
// COST: every case is a real /query and counts against the org-wide daily cap (default 40), so a
// run can consume most of the day; once the cap is gone the remaining cases come back 429, which
// is reported as INCONCLUSIVE, never as a retrieval regression.
//
// Usage:  RAG_BASE_URL=".../prod/" [RAG_AUDIT_LOG_GROUP=/rag/audit-retrieval] \
//         [EVAL_OBSERVATIONS_OUT=run.json] node eval/run_live_eval.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cloudWatchAuditReader, runLiveEval } from './live-runner.mjs';

// Validate the RAW value, then parse: `''.replace(/\/?$/, '/')` is '/', which is truthy, so a guard
// on the normalised value could never fire (the same defect was fixed in scripts/smoke.mjs).
const rawBase = (process.env.RAG_BASE_URL ?? '').trim();
if (!rawBase) {
  console.error('RAG_BASE_URL is required (the /query REST API base, e.g. https://xxxx.execute-api.eu-west-1.amazonaws.com/prod/)');
  process.exit(2);
}
let baseUrl;
try {
  baseUrl = new URL(rawBase).toString().replace(/\/?$/, '/');
} catch {
  console.error(`RAG_BASE_URL is not a valid URL: ${rawBase}`);
  process.exit(2);
}

const HERE = fileURLToPath(new URL('.', import.meta.url));
const golden = JSON.parse(readFileSync(HERE + 'golden_set.json', 'utf8'));
const bars = JSON.parse(readFileSync(HERE + 'bars.json', 'utf8'));

let readAuditRecord;
const auditLogGroup = (process.env.RAG_AUDIT_LOG_GROUP ?? '').trim();
if (auditLogGroup) {
  const { CloudWatchLogsClient, FilterLogEventsCommand } = await import('@aws-sdk/client-cloudwatch-logs');
  const client = new CloudWatchLogsClient({ region: process.env.AWS_REGION ?? 'eu-west-1' });
  readAuditRecord = cloudWatchAuditReader((params) => client.send(new FilterLogEventsCommand(params)), auditLogGroup, {
    startTime: Date.now() - 60_000,
  });
}

const { exitCode, observations } = await runLiveEval({ baseUrl, cases: golden.cases, bars, readAuditRecord });
const out = (process.env.EVAL_OBSERVATIONS_OUT ?? '').trim();
if (out) {
  writeFileSync(out, JSON.stringify(observations, null, 2));
  console.log(`observations written to ${out} - score them with: python3 eval/score.py --observations ${out}`);
}
process.exit(exitCode);
