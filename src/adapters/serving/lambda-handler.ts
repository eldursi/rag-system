// API Gateway REST -> handler adapter. Maps the proxy event to the transport-agnostic QueryRequest
// (handler.ts owns the logic) and the QueryResponse back to a proxy result.
//
// Access (ADR-0019, ADR-0020): in mode `none` the API is public and unauthenticated, with no IP
// allowlist. In mode `secret-header` the edge accepts a request only when `x-rag-proxy-secret`
// equals the deployed secret. The Lambda event types are a minimal local interface, so no
// dependency is needed for a few fields.
import { createHash, timingSafeEqual } from 'node:crypto';
import { auditRejected, handleQuery, type QueryRequest } from '../../modules/serving/handler.js';
import { handleFeedback } from '../../modules/serving/feedback-handler.js';
import type { Router } from '../../modules/router/router.js';
import type { AuditLogPort } from '../../modules/ports/audit-log-port.js';
import type { FeedbackCategory, FeedbackPort, FeedbackVerdict } from '../../modules/ports/feedback-port.js';
import { err, ok, type Result } from '../../core/result/result.js';

// Minimal shape of the API Gateway REST proxy event (only the fields we read).
export interface ApiGatewayProxyEvent {
  readonly body: string | null;
  readonly isBase64Encoded?: boolean;
  readonly headers?: Record<string, string | undefined> | null;
  // '/query' or '/feedback': entry.ts dispatches on it, so one Lambda serves both endpoints.
  readonly resource?: string;
  // requestId is the API Gateway correlation id, returned as the response traceId so an answer can
  // be tied to the logs.
  readonly requestContext?: {
    readonly identity?: { readonly sourceIp?: string };
    readonly requestId?: string;
  };
}

export interface ApiGatewayProxyResult {
  readonly statusCode: number;
  readonly headers: Record<string, string>;
  readonly body: string;
}

export interface LambdaInvocationContext {
  getRemainingTimeInMillis(): number;
}

// Kinds this edge emits before a request reaches the Router. They are not AppError kinds, but they
// reach `body.kind` the same way, so `contracts/query-response.contract.json` pins this list too.
export const REQUEST_ERROR_KINDS = [
  'request/disallowed-origin',
  'request/unsupported-media-type',
  'request/malformed',
  'request/forbidden',
] as const;
type RequestErrorKind = (typeof REQUEST_ERROR_KINDS)[number];

// secret-header mode: the header the trusted proxy (the Backstage backend plugin) sets, and the
// source of the expected value (read once per cold start by the composition root).
export const PROXY_SECRET_HEADER = 'x-rag-proxy-secret';
export type ProxySecret = () => Promise<string>;

// The session id an earlier answer returned. The Backstage backend plugin forwards it on /query;
// CORS allows it.
export const SESSION_HEADER = 'x-rag-session-id';
// The caller's correlation key for the audit record. The CORS preflight allows it.
export const IDEMPOTENCY_HEADER = 'x-idempotency-key';

// The caller header the Backstage backend plugin sets: a SHA-256 of the signed-in user. Read only
// in secret-header mode, where only the plugin can reach this code, to bind a session to its
// owner. In mode `none` anyone can send it, so it binds nothing there.
export const USER_HEADER = 'x-rag-user';

// Constant-time comparison. Hashing first gives both sides the same length, so neither the
// comparison nor a length check leaks how much of the secret a guess got right.
async function hasProxySecret(event: ApiGatewayProxyEvent, proxySecret: ProxySecret): Promise<boolean> {
  const given = header(event, PROXY_SECRET_HEADER);
  if (!given) return false;
  const digest = (v: string) => createHash('sha256').update(v, 'utf8').digest();
  return timingSafeEqual(digest(given), digest(await proxySecret()));
}

// The hard Lambda timeout is 25 s. Keep 4 s for serialisation and the required audit write after
// cancellation, rather than letting the runtime stop the process mid-request.
export const QUERY_DEADLINE_AUDIT_RESERVE_MS = 4_000;

export interface BrowserRequestPolicy {
  // Origins allowed to call this API from a browser. An empty list disables direct browser access
  // and keeps originless server-to-server calls, including the Backstage backend proxy. It only
  // stops untrusted browser pages from starting paid work; it is not access control.
  readonly trustedOrigins: readonly string[];
}

const NO_BROWSER_ORIGINS: BrowserRequestPolicy = { trustedOrigins: [] };
const JSON_HEADERS = { 'content-type': 'application/json' };

// Upper bound on a query (chars) on the unauthenticated endpoint: an unbounded body would flow
// into a paid model call. Generous for real questions, well under the API Gateway 10 MB limit.
const MAX_QUERY_CHARS = 4000;
// Upper bound on the caller's correlation key, so a huge header cannot bloat the audit record.
const MAX_IDEMPOTENCY_KEY_CHARS = 256;

// The marker the audit-delivery failure metric filter counts in the query Lambda's log group
// (infra/constructs/observability-construct.ts); the observability fitness test pins both.
export const AUDIT_DELIVERY_FAILED = 'audit-delivery-failed';

// A rejected request is audited best effort, so its failed write never changes the response; an
// answered one fails closed. This wrapper logs 1 line per failed or thrown write on both paths,
// so the audit-failure alarm sees the one that withholds answers too.
function reportingDeliveryFailure(auditLog: AuditLogPort): AuditLogPort {
  return {
    recordQuery: async (event) => {
      try {
        const written = await auditLog.recordQuery(event);
        if (!written.ok) console.error(JSON.stringify({ event: AUDIT_DELIVERY_FAILED, detail: written.error.message }));
        return written;
      } catch (reason) {
        console.error(JSON.stringify({ event: AUDIT_DELIVERY_FAILED, detail: String(reason) }));
        throw reason;
      }
    },
  };
}

interface EdgeRejection {
  readonly status: number;
  readonly error: string; // to the caller
  readonly note: string; // to the /query audit record
  readonly kind: RequestErrorKind;
}

// The checks both routes run, in order: the proxy secret first (so an anonymous caller cannot spend
// the org-wide cap), then the browser origin, then the content type, then the body parse.
// CORS only stops an untrusted page from reading a response, not from starting paid work, so a
// browser Origin is rejected before routing. A request without Origin is kept for the Backstage
// server-side proxy and other non-browser callers.
async function edgeGate(
  event: ApiGatewayProxyEvent,
  browserPolicy: BrowserRequestPolicy,
  proxySecret: ProxySecret | undefined,
): Promise<Result<object, EdgeRejection>> {
  if (proxySecret && !(await hasProxySecret(event, proxySecret))) {
    return err({ status: 403, error: 'forbidden', note: 'missing or wrong proxy secret', kind: 'request/forbidden' });
  }
  const origin = header(event, 'origin');
  if (origin && !isTrustedBrowserOrigin(event, origin, browserPolicy)) {
    return err({ status: 403, error: 'browser origin is not allowed', note: 'disallowed origin', kind: 'request/disallowed-origin' });
  }
  if (!isJsonContentType(header(event, 'content-type'))) {
    return err({ status: 415, error: 'content-type must be application/json', note: 'unsupported content type', kind: 'request/unsupported-media-type' });
  }
  const body = parseJsonObjectBody(event);
  if (!body.ok) return err({ status: 400, error: body.error.message, note: body.error.note, kind: 'request/malformed' });
  return body;
}

// Builds the /query Lambda handler over a composed Router and AuditLogPort, so tests run it with
// fakes and the production entry supplies real adapters.
export function makeApiGatewayHandler(
  router: Router,
  auditLog: AuditLogPort,
  browserPolicy: BrowserRequestPolicy = NO_BROWSER_ORIGINS,
  proxySecret?: ProxySecret, // set only in secret-header mode
): (event: ApiGatewayProxyEvent, context?: LambdaInvocationContext) => Promise<ApiGatewayProxyResult> {
  const reportedAuditLog = reportingDeliveryFailure(auditLog);
  return async (event, context) => {
    const sourceIp = event.requestContext?.identity?.sourceIp;
    const origin = header(event, 'origin');
    // A rejected request is still audited, best effort: a 400 stays a 400.
    const reject = async (
      { status, error, note, kind }: EdgeRejection,
      queryText = '',
      idempotencyKey = '',
    ): Promise<ApiGatewayProxyResult> => {
      await auditRejected(reportedAuditLog, { status, note, queryText, idempotencyKey, sourceIp });
      return json(status, { error, kind }, origin, browserPolicy);
    };
    const malformed = (error: string, note = error): EdgeRejection => ({ status: 400, error, note, kind: 'request/malformed' });

    const body = await edgeGate(event, browserPolicy, proxySecret);
    if (!body.ok) return reject(body.error);
    const fields = body.value as { text?: unknown; idempotencyKey?: unknown };
    const text = typeof fields.text === 'string' ? fields.text : '';
    if (text.trim() === '') {
      return reject(malformed('missing required field: text', 'missing text'));
    }
    if (text.length > MAX_QUERY_CHARS) {
      return reject(malformed(`text exceeds ${MAX_QUERY_CHARS} characters`, 'text too long'), text.slice(0, MAX_QUERY_CHARS));
    }

    // The request key is correlation only: it does not deduplicate or authorize paid work, and
    // each request takes a new allowance (ADR-0007).
    const idempotencyKey = (
      header(event, IDEMPOTENCY_HEADER) ??
      (typeof fields.idempotencyKey === 'string' ? fields.idempotencyKey : '')
    ).trim();
    if (idempotencyKey === '') {
      return reject(malformed('missing idempotency key'), text);
    }
    if (idempotencyKey.length > MAX_IDEMPOTENCY_KEY_CHARS) {
      return reject(malformed('idempotency key too long'), text);
    }

    // The session id is carried, not checked: its format is the generation engine's, and a value it
    // cannot continue starts a new session, never a 4xx. In secret-header mode the session is bound
    // to the caller (`session-binding.ts`).
    const sessionId = header(event, SESSION_HEADER)?.trim();
    const binding = proxySecret ? { owner: header(event, USER_HEADER)?.trim() ?? '', secret: await proxySecret() } : undefined;

    const req: QueryRequest = {
      text,
      sourceIp,
      idempotencyKey,
      ...(sessionId ? { sessionId } : {}),
      traceId: event.requestContext?.requestId, // handler mints one if API Gateway did not supply it
      ...(context ? { deadlineMs: Math.max(1, context.getRemainingTimeInMillis() - QUERY_DEADLINE_AUDIT_RESERVE_MS) } : {}),
    };
    const response = await handleQuery(router, reportedAuditLog, req, binding);
    return json(response.status, response.body, origin, browserPolicy);
  };
}

// /feedback edge. Feedback never touches retrieval, cost or the answer path, and a rejection is
// not audited.
export function makeFeedbackHandler(
  feedback: FeedbackPort,
  browserPolicy: BrowserRequestPolicy = NO_BROWSER_ORIGINS,
  proxySecret?: ProxySecret, // set only in secret-header mode
): (event: ApiGatewayProxyEvent) => Promise<ApiGatewayProxyResult> {
  return async (event) => {
    const sourceIp = event.requestContext?.identity?.sourceIp;
    const origin = header(event, 'origin');
    const body = await edgeGate(event, browserPolicy, proxySecret);
    if (!body.ok) return json(body.error.status, { error: body.error.error, kind: body.error.kind }, origin, browserPolicy);
    const f = body.value as { traceId?: unknown; verdict?: unknown; category?: unknown; comment?: unknown };
    const response = await handleFeedback(
      {
        traceId: typeof f.traceId === 'string' ? f.traceId : '',
        verdict: f.verdict as FeedbackVerdict, // handler validates the value
        // Any present value goes through, so the handler can 400 a non-string category.
        ...(f.category !== undefined ? { category: f.category as FeedbackCategory } : {}),
        ...(typeof f.comment === 'string' ? { comment: f.comment } : {}),
        ...(sourceIp ? { sourceIp } : {}),
      },
      feedback,
    );
    return json(response.status, response.body, origin, browserPolicy);
  };
}

// Why a body could not be read: `message` goes to the caller, `note` to the /query audit record.
interface BodyError {
  readonly message: string;
  readonly note: string;
}

// Decodes (API Gateway may base64-encode it) and parses the body, shared by both edges so a
// malformed body is a 400, not a 500. It must be a non-null object before fields are read:
// JSON.parse of "null"/"1"/'"x"' yields a non-object, and `null.text` would throw.
function parseJsonObjectBody(event: ApiGatewayProxyEvent): Result<object, BodyError> {
  let raw: string;
  try {
    raw = event.body == null ? '' : event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  } catch {
    return err({ message: 'invalid body encoding', note: 'invalid body encoding' });
  }
  let parsed: unknown;
  try {
    parsed = raw === '' ? {} : JSON.parse(raw);
  } catch {
    return err({ message: 'invalid JSON body', note: 'invalid JSON body' });
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return err({ message: 'body must be a JSON object', note: 'body not a JSON object' });
  }
  return ok(parsed);
}

function header(event: ApiGatewayProxyEvent, name: string): string | undefined {
  const headers = event.headers ?? {};
  // HTTP headers are case-insensitive; API Gateway preserves case, so scan case-insensitively.
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === name && typeof v === 'string') return v;
  }
  return undefined;
}

function isJsonContentType(value: string | undefined): boolean {
  return value?.split(';', 1)[0]?.trim().toLowerCase() === 'application/json';
}

function isTrustedBrowserOrigin(
  event: ApiGatewayProxyEvent,
  origin: string,
  browserPolicy: BrowserRequestPolicy,
): boolean {
  if (browserPolicy.trustedOrigins.includes(origin)) return true;
  // The diagnostic console (infra/ui) is served from this same REST API, so a same-origin request
  // is allowed without operators knowing the generated API hostname at deploy time.
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'https:' && parsed.host === header(event, 'host');
  } catch {
    return false;
  }
}

function json(
  statusCode: number,
  body: unknown,
  origin?: string,
  browserPolicy: BrowserRequestPolicy = NO_BROWSER_ORIGINS,
): ApiGatewayProxyResult {
  const corsHeaders: Record<string, string> = origin && browserPolicy.trustedOrigins.includes(origin)
    ? { 'access-control-allow-origin': origin, vary: 'Origin' }
    : {};
  return { statusCode, headers: { ...JSON_HEADERS, ...corsHeaders }, body: JSON.stringify(body) };
}
