// API Gateway REST → handler adapter. Maps the proxy event to the transport-agnostic QueryRequest
// (handler.ts owns the actual logic), and the QueryResponse back to a proxy result. This is the
// thin edge of ticket #6.
//
// ACCESS (ADR-0019): the API is public and unauthenticated; there is no IP allowlist. Do not add
// IP filtering here. Backstage is the intended route, not an enforced boundary. This adapter only
// shapes request/response. AWS Lambda/event types are kept as a minimal local
// interface so we don't take a dependency just for a few fields (no AWS SDK import needed here).
import { auditRejected, handleQuery, type QueryRequest } from '../../modules/serving/handler.js';
import { handleFeedback } from '../../modules/serving/feedback-handler.js';
import type { Router } from '../../modules/router/router.js';
import type { AuditLogPort } from '../../modules/ports/audit-log-port.js';
import type { FeedbackPort, FeedbackVerdict } from '../../modules/ports/feedback-port.js';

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

// The hard Lambda timeout is 25s. Keep four seconds for serialisation and the required audit
// write after cancellation rather than letting the runtime terminate the process mid-request.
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
] as const;

export const QUERY_DEADLINE_AUDIT_RESERVE_MS = 4_000;

export interface BrowserRequestPolicy {
  // Origins permitted to make browser requests directly to this API. An empty list deliberately
  // disables direct browser access while allowing originless server-to-server calls, including the
  // Backstage backend proxy. This is not an identity/ACL mechanism; the API Gateway IP policy
  // remains the network admission control (ADR-0009).
  readonly trustedOrigins: readonly string[];
}

const NO_BROWSER_ORIGINS: BrowserRequestPolicy = { trustedOrigins: [] };
const JSON_HEADERS = { 'content-type': 'application/json' };

// Upper bound on a query (chars). Defence-in-depth on the no-auth, public endpoint
// (ADR-0019 accepts no per-user throttling): an unbounded body would flow straight into a paid
// agentic call. Generous for real questions; well under the API Gateway 10 MB payload limit.
const MAX_QUERY_CHARS = 4000;

// The marker the audit-delivery failure metric filter counts in the query Lambda's log group
// (infra/constructs/observability-construct.ts, D-76); the observability fitness test pins both.
export const AUDIT_DELIVERY_FAILED = 'audit-delivery-failed';

// A rejected request is audited best effort (ADR-0019), so its failed write never changes the
// response. This wrapper makes the failure visible: one log line per failed or thrown write.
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
): (event: ApiGatewayProxyEvent, context?: LambdaInvocationContext) => Promise<ApiGatewayProxyResult> {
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
      await auditRejected(reportingDeliveryFailure(auditLog), { status, note, queryText, idempotencyKey, sourceIp });
      return json(status, { error, kind }, origin, browserPolicy);
    };

    // CORS only prevents an untrusted page from READING a response; it does not reliably prevent
    // that page from initiating paid work. Reject a browser Origin before parsing or routing. A
    // request without Origin is intentionally retained for the authenticated Backstage server-side
    // proxy and other approved non-browser integrations.
    if (origin && !isTrustedBrowserOrigin(event, origin, browserPolicy)) {
      return reject(403, 'browser origin is not allowed', 'disallowed origin', '', '', 'request/disallowed-origin');
    }
    if (!isJsonContentType(header(event, 'content-type'))) {
      return reject(415, 'content-type must be application/json', 'unsupported content type', '', '', 'request/unsupported-media-type');
    }

    // API Gateway may base64-encode the body; decode before parsing.
    let raw: string;
    try {
      raw = event.body == null ? '' : event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    } catch {
      return reject(400, 'invalid body encoding', 'invalid body encoding');
    }
    // Parse defensively - a malformed body is a 400, not a 500.
    let parsed: unknown;
    try {
      parsed = raw === '' ? {} : JSON.parse(raw);
    } catch {
      return reject(400, 'invalid JSON body', 'invalid JSON body');
    }
    // Must be a non-null object before reading fields: JSON.parse of "null"/"1"/'"x"' yields a
    // non-object, and `null.text` would throw a 500 (Codex MEDIUM).
    if (typeof parsed !== 'object' || parsed === null) {
      return reject(400, 'body must be a JSON object', 'body not a JSON object');
    }
    const fields = parsed as { text?: unknown; idempotencyKey?: unknown };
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
      header(event, 'x-idempotency-key') ??
      (typeof fields.idempotencyKey === 'string' ? fields.idempotencyKey : '')
    ).trim();
    if (idempotencyKey === '') {
      return reject(400, 'missing idempotency key', 'missing idempotency key', text);
    }
    if (idempotencyKey.length > 256) {
      return reject(400, 'idempotency key too long', 'idempotency key too long', text);
    }

    const req: QueryRequest = {
      text,
      sourceIp,
      idempotencyKey,
      traceId: event.requestContext?.requestId, // handler mints one if API Gateway didn't supply it
      ...(context ? { deadlineMs: Math.max(1, context.getRemainingTimeInMillis() - QUERY_DEADLINE_AUDIT_RESERVE_MS) } : {}),
    };
    const response = await handleQuery(router, auditLog, req);
    return json(response.status, response.body, origin, browserPolicy);
  };
}

// /feedback edge (same public REST API). Parses the proxy event into a FeedbackRequest and
// delegates to the transport-agnostic handler. Isolated from /query - feedback never touches
// retrieval, cost, or the answer path.
export function makeFeedbackHandler(
  feedback: FeedbackPort,
  browserPolicy: BrowserRequestPolicy = NO_BROWSER_ORIGINS,
): (event: ApiGatewayProxyEvent) => Promise<ApiGatewayProxyResult> {
  return async (event) => {
    const sourceIp = event.requestContext?.identity?.sourceIp;
    const origin = header(event, 'origin');
    if (origin && !isTrustedBrowserOrigin(event, origin, browserPolicy)) {
      return json(403, { error: 'browser origin is not allowed', kind: 'request/disallowed-origin' }, origin, browserPolicy);
    }
    if (!isJsonContentType(header(event, 'content-type'))) {
      return json(415, { error: 'content-type must be application/json', kind: 'request/unsupported-media-type' }, origin, browserPolicy);
    }
    let raw: string;
    try {
      raw = event.body == null ? '' : event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    } catch {
      return json(400, { error: 'invalid body encoding' }, origin, browserPolicy);
    }
    let parsed: unknown;
    try {
      parsed = raw === '' ? {} : JSON.parse(raw);
    } catch {
      return json(400, { error: 'invalid JSON body' }, origin, browserPolicy);
    }
    if (typeof parsed !== 'object' || parsed === null) {
      return json(400, { error: 'body must be a JSON object' }, origin, browserPolicy);
    }
    const f = parsed as { traceId?: unknown; verdict?: unknown; comment?: unknown };
    const response = await handleFeedback(
      {
        traceId: typeof f.traceId === 'string' ? f.traceId : '',
        verdict: f.verdict as FeedbackVerdict, // handler validates the value
        ...(typeof f.comment === 'string' ? { comment: f.comment } : {}),
        ...(sourceIp ? { sourceIp } : {}),
      },
      feedback,
    );
    return json(response.status, response.body, origin, browserPolicy);
  };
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
  // do not require operators to know the generated API hostname at deploy time.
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
