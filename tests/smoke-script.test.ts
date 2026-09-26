// The deploy smoke test, tested against a stub of the API it probes.
//
// `scripts/smoke.mjs` is the first thing anyone runs against a new deployment, and until now
// nothing checked that it says the right thing. That mattered: its usage guard could never fire,
// because it validated `base` AFTER normalising, and `''.replace(/\/?$/, '/')` is `'/'` - truthy.
// Running it with no environment variable produced "TypeError: Failed to parse URL from /" and a
// stack trace instead of the one line telling you what to set.
//
// These tests assert what an OPERATOR sees, since that is the script's entire product: a verdict,
// and - when the verdict is a failure - whether it is their deployment or their daily budget.
import { describe, it, expect, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Vitest's default `testTimeout` is 5000 ms, and every test in this file spawns a real Node
// subprocess. The first one also pays interpreter start-up, so it is the one that tips over: on
// 2026-09-26 it failed at 5108 ms with `Test timed out in 5000ms` under CPU contention, while the
// other spawn tests in the same file finished in 375-1512 ms and the whole file passed in isolation.
// A required check that fails randomly teaches people to re-run instead of investigate, so the
// budget is raised here rather than left to luck. Scoped to this file deliberately: a global raise
// would hide slowness in the ~450 tests that legitimately run in milliseconds.
vi.setConfig({ testTimeout: 30_000 });


const SCRIPT = fileURLToPath(new URL('../scripts/smoke.mjs', import.meta.url));

interface Reply { status: number; body?: unknown }

/** A stub /query API. `plan` maps a path to the reply, so each test states only what it changes. */
async function withStub(
  plan: { ui?: Reply; query?: Reply | ((n: number) => Reply); feedback?: Reply },
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  let queryCount = 0;
  const server: Server = createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0]!;
    let reply: Reply;
    if (path === '/query') {
      queryCount += 1;
      reply = typeof plan.query === 'function' ? plan.query(queryCount) : (plan.query ?? { status: 200, body: {} });
    } else if (path === '/feedback') {
      reply = plan.feedback ?? { status: 200, body: {} };
    } else {
      reply = plan.ui ?? { status: 200, body: {} };
    }
    // Drain the request body so the client is never left waiting on backpressure.
    req.resume();
    req.on('end', () => {
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply.body ?? {}));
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

function runSmoke(baseUrl: string | undefined): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const env = { ...process.env };
    if (baseUrl === undefined) delete env.RAG_BASE_URL;
    else env.RAG_BASE_URL = baseUrl;
    execFile(process.execPath, [SCRIPT], { env, timeout: 60_000 }, (error, stdout, stderr) => {
      resolve({ code: (error as { code?: number } | null)?.code ?? 0, out: `${stdout}${stderr}` });
    });
  });
}

const GROUNDED = {
  status: 200,
  body: { answer: 'The on-call engineer owns it.', citations: [{ snippet: 'x' }], refused: false,
          degraded: false, contextUsagePercent: 50, lane: 'exact', latencyMs: 120, traceId: 't-1' },
};

describe('smoke script: it tells you how to run it', () => {
  it('prints usage and exits 2 when RAG_BASE_URL is unset', async () => {
    const { code, out } = await runSmoke(undefined);
    expect(code).toBe(2);
    expect(out).toContain('RAG_BASE_URL is required');
    // The failure this replaces. A stack trace is not usage guidance.
    expect(out).not.toContain('Failed to parse URL');
  });

  it('treats a whitespace-only value as unset', async () => {
    const { code, out } = await runSmoke('   ');
    expect(code).toBe(2);
    expect(out).toContain('RAG_BASE_URL is required');
  });

  it('rejects a value that is not a URL, without a stack trace', async () => {
    const { code, out } = await runSmoke('not a url');
    expect(code).toBe(2);
    expect(out).toContain('not a valid URL');
    expect(out).not.toContain('TypeError');
  });
});

describe('smoke script: it reports what a healthy deployment looks like', () => {
  it('passes every check and states the budget it spent', async () => {
    await withStub(
      { query: (n) => (n === 2 ? { status: 200, body: { ...GROUNDED.body, refused: true, citations: [] } }
                                : n === 3 ? { status: 400, body: {} } : GROUNDED) },
      async (base) => {
        const { code, out } = await runSmoke(base);
        expect(out).toContain('SMOKE OK');
        expect(code).toBe(0);
        // Two guarded attempts: grounded and out-of-corpus. The keyless one is rejected at the
        // edge before the cost guard, so it is free.
        expect(out).toContain('Guarded attempts consumed by this run: 2');
      },
    );
  });
});

describe('smoke script: a failure says whose fault it is', () => {
  // The three that are the system WORKING and telling you something, not a broken deploy. Getting
  // these wrong costs an hour of looking at the wrong logs.
  const cases: ReadonlyArray<[number, RegExp]> = [
    [429, /DAILY CAP is exhausted/],
    [503, /answering is PAUSED/i],
    [403, /not in the API allowlist/],
  ];
  for (const [status, expected] of cases) {
    it(`explains a ${status} rather than just reporting it`, async () => {
      await withStub({ query: { status, body: {} } }, async (base) => {
        const { code, out } = await runSmoke(base);
        expect(code).toBe(1);
        expect(out).toMatch(expected);
        expect(out).toContain('not a deploy failure');
      });
    });
  }

  it('announces the feedback check as SKIPPED when there is no traceId to use', async () => {
    await withStub({ query: { status: 500, body: {} } }, async (base) => {
      const { code, out } = await runSmoke(base);
      expect(code).toBe(1);
      // Previously this check just vanished, so the run printed one fewer line and read as a pass
      // with less detail rather than an untested contract.
      expect(out).toContain('SKIP');
      expect(out).toContain('Checks skipped: 1');
    });
  });
});
