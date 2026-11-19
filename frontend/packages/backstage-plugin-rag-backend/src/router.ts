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

  async function forward(route: Route, req: express.Request, res: express.Response): Promise<void> {
    const credentials = await httpAuth.credentials(req, { allow: ['user'] });
    const { userEntityRef } = await userInfo.getUserInfo(credentials);

    // A fresh header set: the caller's Origin, Cookie and Authorization are never forwarded.
    // x-rag-user is correlation only, never trust (D-93); the hash keeps names out of API logs.
    const user = createHash('sha256').update(userEntityRef).digest('hex');
    let headers: Record<string, string> = { 'content-type': 'application/json', 'x-rag-user': user };
    const idempotencyKey = req.header('x-idempotency-key');
    if (route === '/query' && idempotencyKey !== undefined) headers['x-idempotency-key'] = idempotencyKey;
    if (route === '/query') headers = withSessionHeader(headers, req.header(SESSION_HEADER));

    const outcome = await callApi(route, protectRequest(protection, headers, proxySecret), req.body);
    // Never the question text and never the entity ref in clear.
    logger.info('rag request forwarded', {
      user,
      route,
      status: outcome.status,
      ...(outcome.traceId ? { traceId: outcome.traceId } : {}),
    });
    res.status(outcome.status).type('application/json').send(outcome.body);
  }

  /** Calls the RAG API. Its status and JSON body pass through unchanged; failures map to contract kinds. */
  async function callApi(route: Route, headers: Record<string, string>, body: unknown): Promise<Outcome> {
    // One deadline covers the whole exchange, including reading the body.
    const signal = AbortSignal.timeout(timeoutMs);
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
      return signal.aborted ? TIMED_OUT : UNREACHABLE;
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
