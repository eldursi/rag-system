// API Gateway REST → handler adapter. Maps the proxy event to the transport-agnostic QueryRequest
// (handler.ts owns the actual logic, D-69), and the QueryResponse back to a proxy result.
//
// ACCESS (ADR-0019, ADR-0020): in mode `none` the API is public and unauthenticated; there is no IP
// allowlist. Do not add IP filtering here. In mode `secret-header` the edge accepts a request only
// when `x-rag-proxy-secret` equals the deployed secret (D-95). Otherwise this adapter only
// shapes request/response. AWS Lambda/event types are kept as a minimal local
// interface so we don't take a dependency just for a few fields (no AWS SDK import needed here).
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
  // The API Gateway resource path ('/query', '/feedback') - entry.ts dispatches on it so one
  // Lambda serves both endpoints.
  readonly resource?: string;
  // requestId is the API Gateway correlation id; passed through as the response traceId so a
  // user-facing answer can be tied back to CloudWatch logs (response v2).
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

// Kinds this EDGE emits, before a request ever reaches the Router - so they are not `AppError`
// kinds, but they are on the wire in `body.kind` exactly like one. The client narrows `kind`
// against the union of both lists, and without this it classified all three as "unknown".
//
// Exported because this list is half of what `contracts/query-response.contract.json` pins.
//
// The SITES below still use the literal, deliberately. An earlier version addressed them by index
// - `kind: REQUEST_ERROR_KINDS[0]` - which removed a duplicated string and, in exchange, made a
// 403 unreadable at the place you actually read it. The type below is the union, so a literal the
// list does not know about is a compile error; the duplication was never the risk.
export const REQUEST_ERROR_KINDS = [
  'request/disallowed-origin',
  'request/unsupported-media-type',
  'request/malformed',
  'request/forbidden',
] as const;

// secret-header mode (ADR-0020, D-95): the header the trusted proxy (the Backstage backend plugin)
// injects, and the source of the expected value (read once per cold start by the composition root).
export const PROXY_SECRET_HEADER = 'x-rag-proxy-secret';
export type ProxySecret = () => Promise<string>;

// The conversation header (ticket 70, D-120): the session id an earlier answer returned. The
// Backstage backend plugin forwards it on /query (its `apiProtection.ts`); CORS allows it.
export const SESSION_HEADER = 'x-rag-session-id';
// The caller's correlation key for the audit record (ADR-0007). The CORS preflight allows it (infra).
export const IDEMPOTENCY_HEADER = 'x-idempotency-key';

// The caller header the Backstage backend plugin sets: a SHA-256 of the signed-in user (D-93).
// Read only in secret-header mode, where only the plugin can reach this code, to bind a session to
// its owner (D-122). In mode `none` anyone can send it, so it binds nothing there.
export const USER_HEADER = 'x-rag-user';

// Constant-time comparison. Hashing first gives both sides the same length, so neither the
// comparison nor an early length check leaks how much of the secret a guess got right.
async function hasProxySecret(event: ApiGatewayProxyEvent, proxySecret: ProxySecret): Promise<boolean> {
  const given = header(event, PROXY_SECRET_HEADER);
  if (!given) return false;
  const digest = (v: string) => createHash('sha256').update(v, 'utf8').digest();
  return timingSafeEqual(digest(given), digest(await proxySecret()));
}

// The hard Lambda timeout is 25s (D-33). Keep four seconds for serialisation and the required audit
// write after cancellation rather than letting the runtime terminate the process mid-request (D-86).
export const QUERY_DEADLINE_AUDIT_RESERVE_MS = 4_000;

export interface BrowserRequestPolicy {
  // Origins permitted to make browser requests directly to this API. An empty list deliberately
  // disables direct browser access while allowing originless server-to-server calls, including the
  // Backstage backend proxy (browser-origin policy, D-86). No network admission control exists
  // (ADR-0019, D-48). This policy only stops untrusted browser pages from starting paid work.
  readonly trustedOrigins: readonly string[];
}

const NO_BROWSER_ORIGINS: BrowserRequestPolicy = { trustedOrigins: [] };
const JSON_HEADERS = { 'content-type': 'application/json' };

// Upper bound on a query (chars). Defence-in-depth on the no-auth, public endpoint
// (ADR-0019 accepts no per-user throttling): an unbounded body would flow straight into a paid
// answer-lane call. Generous for real questions; well under the API Gateway 10 MB payload limit (D-32).
const MAX_QUERY_CHARS = 4000;
// Upper bound on the caller's correlation key, so a huge header cannot bloat the audit record.
const MAX_IDEMPOTENCY_KEY_CHARS = 256;

// The marker the audit-delivery failure metric filter counts in the query Lambda's log group
// (infra/constructs/observability-construct.ts, D-76); the observability fitness test pins both.
export const AUDIT_DELIVERY_FAILED = 'audit-delivery-failed';

// A rejected request is audited best effort (ADR-0019), so its failed write never changes the
// response; an answered one fails closed. This wrapper makes either failure visible: one log line
// per failed or thrown write.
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

// Builds the Lambda handler bound to a composed Router + AuditLogPort, so the same mapping is
// testable with fakes and the production entry just supplies real adapters.
export function makeApiGatewayHandler(
  router: Router,
  auditLog: AuditLogPort,
  browserPolicy: BrowserRequestPolicy = NO_BROWSER_ORIGINS,
  proxySecret?: ProxySecret, // set only in secret-header mode (ADR-0020)
): (event: ApiGatewayProxyEvent, context?: LambdaInvocationContext) => Promise<ApiGatewayProxyResult> {
  // Both audit paths log a failed write: the best-effort rejected path and the fail-closed answered
  // path, so the audit-failure alarm sees the one that withholds answers too (review M10).
  const reportedAuditLog = reportingDeliveryFailure(auditLog);
  return async (event, context) => {
    const sourceIp = event.requestContext?.identity?.sourceIp;
    const origin = header(event, 'origin');
    // A request rejected here is still audited, through the same audit projection as an answered
    // one. `auditRejected` applies the best-effort policy (ADR-0019, D-69): a 400 stays a 400.
    const reject = async (
      status: number,
      error: string,
      note: string,
      queryText = '',
      idempotencyKey = '',
      kind: (typeof REQUEST_ERROR_KINDS)[number] = 'request/malformed',
    ): Promise<ApiGatewayProxyResult> => {
      await auditRejected(reportedAuditLog, { status, note, queryText, idempotencyKey, sourceIp });
      return json(status, { error, kind }, origin, browserPolicy);
    };

    // First check: an anonymous caller is turned away before any other work, and long before the
    // Router's cost guard, so it cannot spend the org-wide cap (ADR-0020, D-95).
    if (proxySecret && !(await hasProxySecret(event, proxySecret))) {
      return reject(403, 'forbidden', 'missing or wrong proxy secret', '', '', 'request/forbidden');
    }
    // CORS only prevents an untrusted page from READING a response; it does not reliably prevent
    // that page from initiating paid work. Reject a browser Origin before parsing or routing. A
    // request without Origin is intentionally retained for the Backstage server-side proxy and
    // other non-browser integrations (browser-origin policy, D-86).
    if (origin && !isTrustedBrowserOrigin(event, origin, browserPolicy)) {
      return reject(403, 'browser origin is not allowed', 'disallowed origin', '', '', 'request/disallowed-origin');
    }
    if (!isJsonContentType(header(event, 'content-type'))) {
      return reject(415, 'content-type must be application/json', 'unsupported content type', '', '', 'request/unsupported-media-type');
    }

    const body = parseJsonObjectBody(event);
    if (!body.ok) return reject(400, body.error.message, body.error.note);
    const fields = body.value as { text?: unknown; idempotencyKey?: unknown };
    const text = typeof fields.text === 'string' ? fields.text : '';
    if (text.trim() === '') {
      return reject(400, 'missing required field: text', 'missing text');
    }
    if (text.length > MAX_QUERY_CHARS) {
      // Reject oversized input as 400 here rather than letting it hit Bedrock and surface as 502.
      return reject(400, `text exceeds ${MAX_QUERY_CHARS} characters`, 'text too long', text.slice(0, MAX_QUERY_CHARS));
    }

    // Request key is caller-supplied correlation carried to the required audit record. It does not
    // deduplicate or authorize paid work: each fresh request consumes a new allowance (ADR-0007).
    // Keep an explicit key so a caller can correlate a retry with its separate audit entries.
    const idempotencyKey = (
      header(event, IDEMPOTENCY_HEADER) ??
      (typeof fields.idempotencyKey === 'string' ? fields.idempotencyKey : '')
    ).trim();
    if (idempotencyKey === '') {
      return reject(400, 'missing idempotency key', 'missing idempotency key', text);
    }
    if (idempotencyKey.length > MAX_IDEMPOTENCY_KEY_CHARS) {
      return reject(400, 'idempotency key too long', 'idempotency key too long', text);
    }

    // Ticket 70 (D-120): the conversation to continue. Carried, not checked: the format is the
    // generation engine's, and a value it cannot continue starts a new session, never a 4xx.
    // In secret-header mode the session is bound to the caller (D-122, `session-binding.ts`).
    const sessionId = header(event, SESSION_HEADER)?.trim();
    const binding = proxySecret ? { owner: header(event, USER_HEADER)?.trim() ?? '', secret: await proxySecret() } : undefined;

    const req: QueryRequest = {
      text,
      sourceIp,
      idempotencyKey,
      ...(sessionId ? { sessionId } : {}),
      traceId: event.requestContext?.requestId, // handler mints one if API Gateway didn't supply it
      ...(context ? { deadlineMs: Math.max(1, context.getRemainingTimeInMillis() - QUERY_DEADLINE_AUDIT_RESERVE_MS) } : {}),
    };
    const response = await handleQuery(router, reportedAuditLog, req, binding);
    return json(response.status, response.body, origin, browserPolicy);
  };
}

// /feedback edge (same public REST API). Parses the proxy event into a FeedbackRequest and
// delegates to the transport-agnostic handler. Isolated from /query - feedback never touches
// retrieval, cost, or the answer path.
export function makeFeedbackHandler(
  feedback: FeedbackPort,
  browserPolicy: BrowserRequestPolicy = NO_BROWSER_ORIGINS,
  proxySecret?: ProxySecret, // set only in secret-header mode (ADR-0020)
): (event: ApiGatewayProxyEvent) => Promise<ApiGatewayProxyResult> {
  return async (event) => {
    const sourceIp = event.requestContext?.identity?.sourceIp;
    const origin = header(event, 'origin');
    if (proxySecret && !(await hasProxySecret(event, proxySecret))) {
      return json(403, { error: 'forbidden', kind: 'request/forbidden' }, origin, browserPolicy);
    }
    if (origin && !isTrustedBrowserOrigin(event, origin, browserPolicy)) {
      return json(403, { error: 'browser origin is not allowed', kind: 'request/disallowed-origin' }, origin, browserPolicy);
    }
    if (!isJsonContentType(header(event, 'content-type'))) {
      return json(415, { error: 'content-type must be application/json', kind: 'request/unsupported-media-type' }, origin, browserPolicy);
    }
    const body = parseJsonObjectBody(event);
    if (!body.ok) return json(400, { error: body.error.message }, origin, browserPolicy);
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
  // The built-in diagnostic console is served from this exact REST API. Same-origin browser
  // requests are not cross-origin CORS traffic and retain the existing console path;
  // do not require operators to know the generated API hostname at deploy time (D-86).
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
