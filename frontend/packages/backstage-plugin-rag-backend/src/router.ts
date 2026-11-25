import { createHash } from 'node:crypto';
import express from 'express';
import type {
  HttpAuthService,
  LoggerService,
  RootConfigService,
  UserInfoService,
} from '@backstage/backend-plugin-api';
import { SESSION_HEADER, parseApiProtectionMode, protectRequest, withSessionHeader } from './apiProtection';

/** The config reads the router needs; `RootConfigService` satisfies it. */
export type RagRouterConfig = Pick<RootConfigService, 'getString' | 'getOptionalString' | 'getOptionalNumber'>;

/** Services and settings for {@link createRouter}. */
export interface RagRouterOptions {
  httpAuth: HttpAuthService;
  userInfo: UserInfoService;
  logger: LoggerService;
  config: RagRouterConfig;
  /** The HTTP client for calls to the RAG API. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

type Route = '/query' | '/feedback';

const DEFAULT_TIMEOUT_MS = 35_000;

interface Outcome {
  status: number;
  body: string;
  traceId?: string;
}

// The plugin's own failures reuse contract error kinds (contracts/query-response.contract.json).
const UNREACHABLE: Outcome = {
  status: 502,
  body: JSON.stringify({
    error: 'Backstage could not reach Ask the docs. Try again in a few minutes.',
    kind: 'serving/unexpected',
  }),
};
const TIMED_OUT: Outcome = {
  status: 504,
  body: JSON.stringify({ error: 'Ask the docs did not answer in time. Try again.', kind: 'retrieval/timeout' }),
};

// Limits on /query (UI-2, D-139). The API's Lambda holds 20 answers at once; without these, 1 user
// with many tabs could take every slot. The numbers are the owner's decision of 2026-11-25.
const MAX_IN_FLIGHT_PER_USER = 1;
const MAX_IN_FLIGHT_TOTAL = 18; // leaves 2 of the 20 Lambda slots for other callers
const BUCKET_BURST = 5;
const BUCKET_REFILL_PER_MS = 10 / 60_000; // 10 questions per minute
const RETRY_AFTER_SECONDS = '5';

// No contract kind means "slow down" yet, so the 429 reuses the closest one (open item in D-139).
function limited(error: string): Outcome {
  return { status: 429, body: JSON.stringify({ error, kind: 'retrieval/backend-unavailable' }) };
}
const USER_BUSY = limited('You already have a question in progress. Wait for its answer, then ask again.');
const USER_RATE = limited('You asked many questions in a short time. Wait a few seconds, then ask again.');
const ALL_BUSY = limited('Ask the docs is busy. Try again in a few seconds.');

/**
 * In-memory limits for 1 backend process. With several Backstage replicas, each replica keeps its
 * own counts, so the real limits are the numbers above times the replica count. The maps hold only
 * the users with a question in flight or a bucket that is not full, so they stay small.
 */
function createQueryLimiter() {
  const inFlight = new Map<string, number>();
  const buckets = new Map<string, { tokens: number; at: number }>();
  let total = 0;

  function tokensNow(user: string, now: number): number {
    const b = buckets.get(user);
    return b ? Math.min(BUCKET_BURST, b.tokens + (now - b.at) * BUCKET_REFILL_PER_MS) : BUCKET_BURST;
  }

  return {
    /** Takes a slot and a token, or returns the 429 outcome. Call `release` once after an admit. */
    admit(user: string): Outcome | undefined {
      if (total >= MAX_IN_FLIGHT_TOTAL) return ALL_BUSY;
      if ((inFlight.get(user) ?? 0) >= MAX_IN_FLIGHT_PER_USER) return USER_BUSY;
      const now = Date.now();
      for (const u of buckets.keys()) {
        if (tokensNow(u, now) >= BUCKET_BURST) buckets.delete(u); // a full bucket is the same as none
      }
      const tokens = tokensNow(user, now);
      if (tokens < 1) return USER_RATE;
      buckets.set(user, { tokens: tokens - 1, at: now });
      inFlight.set(user, (inFlight.get(user) ?? 0) + 1);
      total += 1;
      return undefined;
    },
    release(user: string): void {
      const n = (inFlight.get(user) ?? 1) - 1;
      if (n > 0) inFlight.set(user, n);
      else inFlight.delete(user);
      total -= 1;
    },
  };
}

/**
 * Builds the `/query` and `/feedback` routes. Each route accepts only a Backstage user credential
 * and forwards the JSON body to the RAG API at `rag.apiBaseUrl`.
 */
export async function createRouter(options: RagRouterOptions): Promise<express.Router> {
  const { httpAuth, userInfo, logger, config } = options;
  const apiBaseUrl = config.getString('rag.apiBaseUrl').replace(/\/+$/, '');
  const timeoutMs = config.getOptionalNumber('rag.timeoutMs') ?? DEFAULT_TIMEOUT_MS;
  const protection = parseApiProtectionMode(config.getOptionalString('rag.apiProtection.mode'));
  // The API's secret-header mode (ADR-0020, D-95). A Backstage secret: never logged.
  const proxySecret = config.getOptionalString('rag.proxySecret');
  const doFetch = options.fetch ?? fetch;
  const limiter = createQueryLimiter();

  async function forward(route: Route, req: express.Request, res: express.Response): Promise<void> {
    // A closed tab stops the upstream call, so it no longer holds a Lambda slot or spends Bedrock
    // cost (UI-2). `res` closes after every response; only a close before the end is the client's.
    const clientGone = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) clientGone.abort();
    });

    const credentials = await httpAuth.credentials(req, { allow: ['user'] });
    const { userEntityRef } = await userInfo.getUserInfo(credentials);

    // A fresh header set: the caller's Origin, Cookie and Authorization are never forwarded.
    // x-rag-user is correlation only, never trust (D-93); the hash keeps names out of API logs.
    const user = createHash('sha256').update(userEntityRef).digest('hex');
    let headers: Record<string, string> = { 'content-type': 'application/json', 'x-rag-user': user };
    const idempotencyKey = req.header('x-idempotency-key');
    if (route === '/query' && idempotencyKey !== undefined) headers['x-idempotency-key'] = idempotencyKey;
    if (route === '/query') headers = withSessionHeader(headers, req.header(SESSION_HEADER));

    if (route === '/query') {
      const refused = limiter.admit(user);
      if (refused) {
        logger.info('rag request limited', { user, route, status: refused.status });
        res.status(refused.status).set('Retry-After', RETRY_AFTER_SECONDS).type('application/json').send(refused.body);
        return;
      }
    }

    let outcome: Outcome;
    try {
      outcome = await callApi(route, protectRequest(protection, headers, proxySecret), req.body, clientGone.signal);
    } finally {
      if (route === '/query') limiter.release(user);
    }
    // Never the question text and never the entity ref in clear.
    logger.info('rag request forwarded', {
      user,
      route,
      status: outcome.status,
      ...(clientGone.signal.aborted ? { clientClosed: true } : {}),
      ...(outcome.traceId ? { traceId: outcome.traceId } : {}),
    });
    if (!clientGone.signal.aborted) res.status(outcome.status).type('application/json').send(outcome.body);
  }

  /** Calls the RAG API. Its status and JSON body pass through unchanged; failures map to contract kinds. */
  async function callApi(
    route: Route,
    headers: Record<string, string>,
    body: unknown,
    clientGone: AbortSignal,
  ): Promise<Outcome> {
    // One deadline covers the whole exchange, including reading the body.
    const deadline = AbortSignal.timeout(timeoutMs);
    const signal = AbortSignal.any([deadline, clientGone]);
    try {
      const response = await doFetch(`${apiBaseUrl}${route}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body ?? {}),
        signal,
      });
      const text = await response.text();
      // A non-JSON body (for example an HTML gateway page) is not the contract: JSON.parse throws.
      const parsed: unknown = JSON.parse(text);
      const traceId = (parsed as { traceId?: unknown } | null)?.traceId;
      return { status: response.status, body: text, traceId: typeof traceId === 'string' ? traceId : undefined };
    } catch {
      return deadline.aborted ? TIMED_OUT : UNREACHABLE;
    }
  }

  const router = express.Router();
  router.use(express.json());
  for (const route of ['/query', '/feedback'] as const) {
    // Express 4 does not catch a rejected promise, so errors (such as Backstage's
    // AuthenticationError and NotAllowedError) go to the host's error middleware through `next`.
    router.post(route, (req, res, next) => {
      forward(route, req, res).catch(next);
    });
  }
  return router;
}
