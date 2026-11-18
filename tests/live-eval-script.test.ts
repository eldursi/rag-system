// The live eval runner, tested against a stub of the /query API it scores.
//
// `eval/run_live_eval.mjs` produces the numbers recorded as this system's measured quality
// baseline, and nothing checked what it does when the endpoint does not answer. Two defects it
// carried, both already found and fixed in its sibling `scripts/smoke.mjs` and left alive here:
//
//   1. The usage guard could never fire. It validated `base` AFTER normalising, and
//      `''.replace(/\/?$/, '/')` is `'/'` - truthy. No environment variable produced
//      "TypeError: Failed to parse URL from /query" and a stack trace.
//   2. `res.ok` was never checked. A 403 (access denied), 429 (daily cap exhausted) or 503
//      (answering paused) parsed to `{}`, so a non-refusal case scored "expected source not
//      cited" - recording an OUTAGE as a retrieval regression, in exactly the artefact whose
//      numbers get believed.
//
// The second one compounds: the golden set is 9 cases and the daily agentic cap defaults to 10,
// so a run can exhaust the budget partway and then score its own budget exhaustion as a quality
// drop. These tests assert the runner refuses to publish a rate it cannot stand behind.
import { describe, it, expect, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

// Vitest's default `testTimeout` is 5000 ms, and every test in this file spawns a real Node
// subprocess. The first one also pays interpreter start-up, so it is the one that tips over: its
// equivalent case in this file already measures 4217 ms against that 5000 ms ceiling, so it needs
// only a slightly slower machine to fail - no contention required. Its sibling
// tests/smoke-script.test.ts did exactly that on 2026-09-26, at 5108 ms.
// A required check that fails randomly teaches people to re-run instead of investigate, so the
// budget is raised here rather than left to luck. Scoped to this file deliberately: a global raise
// would hide slowness in the ~450 tests that legitimately run in milliseconds.
vi.setConfig({ testTimeout: 30_000 });


const SCRIPT = fileURLToPath(new URL('../eval/run_live_eval.mjs', import.meta.url));
const GOLDEN = JSON.parse(
  readFileSync(new URL('../eval/golden_set.json', import.meta.url), 'utf8'),
) as {
  cases: {
    id: string;
    shouldRefuse?: boolean;
    expectSource?: string;
    expectAnswerContains?: string;
  }[];
};

/** A stub /query. `reply` may vary by call number so a test can exhaust a budget mid-run. */
async function withStub(
  reply: (call: number) => { status: number; body?: unknown },
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  let calls = 0;
  const server: Server = createServer((req, res) => {
    calls += 1;
    const r = reply(calls);
    req.resume();
    req.on('end', () => {
      res.writeHead(r.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(r.body ?? {}));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  try {
    await run(`http://127.0.0.1:${port}/`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function runEval(baseUrl: string | undefined): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const env = { ...process.env };
    if (baseUrl === undefined) delete env.RAG_BASE_URL;
    else env.RAG_BASE_URL = baseUrl;
    execFile(process.execPath, [SCRIPT], { env, timeout: 60_000 }, (error, stdout, stderr) => {
      resolve({ code: (error as { code?: number } | null)?.code ?? 0, out: `${stdout}${stderr}` });
    });
  });
}

/**
 * An answer built FROM each case's own expectations, so a healthy run reaches 100%.
 * Derived rather than hardcoded: a case added to the golden set is satisfied automatically, and
 * the test keeps asserting the runner's behaviour rather than a frozen copy of the set.
 */
function answerFor(call: number): { status: number; body: unknown } {
  const c = GOLDEN.cases[call - 1];
  if (c?.shouldRefuse) return { status: 200, body: { refused: true, citations: [] } };
  return {
    status: 200,
    body: {
      refused: false,
      answer: `an answer mentioning ${c?.expectAnswerContains ?? 'nothing in particular'}`,
      citations: c?.expectSource ? [{ sourceUri: `s3://corpus/${c.expectSource}` }] : [],
    },
  };
}

describe('live eval: it tells you how to run it', () => {
  it('prints usage and exits 2 when RAG_BASE_URL is unset', async () => {
    const { code, out } = await runEval(undefined);
    expect(code).toBe(2);
    expect(out).toContain('RAG_BASE_URL is required');
    // The failure this replaces. A stack trace is not usage guidance.
    expect(out).not.toContain('Failed to parse URL');
  });

  it('rejects a malformed URL by name instead of throwing', async () => {
    const { code, out } = await runEval('not-a-url');
    expect(code).toBe(2);
    expect(out).toContain('is not a valid URL');
  });
});

describe('live eval: an outage is not an answer-quality result', () => {
  it('reports a 429 as a budget result, never as a retrieval failure', async () => {
    await withStub(
      () => ({ status: 429, body: { kind: 'cost/cap-exhausted' } }),
      async (baseUrl) => {
        const { code, out } = await runEval(baseUrl);
        expect(out).toContain('DAILY CAP');
        // The defect: this used to read as "expected source ... not cited".
        expect(out).not.toContain('not cited');
        expect(out).toContain('INCONCLUSIVE');
        expect(code).toBe(2); // not 1 - "below bar" would claim it measured quality
      },
    );
  });

  it('names a 403 as an access refusal rather than a bad answer', async () => {
    await withStub(
      () => ({ status: 403 }),
      async (baseUrl) => {
        const { out } = await runEval(baseUrl);
        expect(out).toContain('refused the request');
        expect(out).not.toContain('not cited');
      },
    );
  });

  it('names a 503 as the freshness pause', async () => {
    await withStub(
      () => ({ status: 503 }),
      async (baseUrl) => {
        const { out } = await runEval(baseUrl);
        expect(out).toContain('PAUSED');
      },
    );
  });

  it('publishes NO overall rate when the budget runs out mid-run', async () => {
    // The compounding case: the first cases answer, then the cap is gone. Averaging the answered
    // ones would report a healthy score for a run that mostly never happened; counting the 429s as
    // failures would report a quality collapse. Neither is true, so neither is printed.
    await withStub(
      (call) => (call <= 3 ? answerFor(call) : { status: 429 }),
      async (baseUrl) => {
        const { code, out } = await runEval(baseUrl);
        expect(out).toContain('INCONCLUSIVE');
        expect(out).not.toMatch(/^OVERALL:/m);
        expect(out).toContain('no overall rate is published');
        expect(code).toBe(2);
      },
    );
  });
});

describe('live eval: a complete run still scores', () => {
  it('publishes a rate and exits 0 when every case answers correctly', async () => {
    await withStub(answerFor, async (baseUrl) => {
      const { code, out } = await runEval(baseUrl);
      expect(out).toMatch(/OVERALL: \d+\/\d+/);
      expect(out).not.toContain('INCONCLUSIVE');
      expect(code).toBe(0);
    });
  });

  it('still fails below the bar - a wrong answer is a real result, unlike an outage', async () => {
    await withStub(
      () => ({ status: 200, body: { refused: false, answer: 'unrelated', citations: [] } }),
      async (baseUrl) => {
        const { code, out } = await runEval(baseUrl);
        expect(out).toContain('OVERALL');
        expect(code).toBe(1); // 1 = measured and below bar; 2 = could not measure
      },
    );
  });
});
