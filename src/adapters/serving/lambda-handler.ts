// API Gateway REST → handler adapter. Maps the proxy event to the transport-agnostic QueryRequest
// (handler.ts owns the actual logic), and the QueryResponse back to a proxy result. This is the
// thin edge of ticket #6.
//
// ACCESS (ADR-0009): the office/VPN IP allowlist is enforced by the API Gateway REST resource
// policy (aws:SourceIp), NOT here — do not re-implement IP filtering in the Lambda (invariant #12).
// This adapter only shapes request/response. AWS Lambda/event types are kept as a minimal local
// interface so we don't take a dependency just for a few fields (no AWS SDK import needed here).
import { handleQuery, type QueryRequest } from '../../modules/serving/handler.js';
import type { Router } from '../../modules/router/router.js';
import type { AuditLogPort } from '../../modules/ports/audit-log-port.js';

// Minimal shape of the API Gateway REST proxy event (only the fields we read).
export interface ApiGatewayProxyEvent {
  readonly body: string | null;
  readonly isBase64Encoded?: boolean;
  readonly headers?: Record<string, string | undefined> | null;
  readonly requestContext?: { readonly identity?: { readonly sourceIp?: string } };
}

export interface ApiGatewayProxyResult {
  readonly statusCode: number;
  readonly headers: Record<string, string>;
  readonly body: string;
}

const JSON_HEADERS = { 'content-type': 'application/json' };

// Upper bound on a query (chars). Defence-in-depth on the no-auth, IP-allowlisted endpoint
// (ADR-0009 accepts no per-user throttling): an unbounded body would flow straight into a paid
// agentic call. Generous for real questions; well under the API Gateway 10 MB payload limit.
const MAX_QUERY_CHARS = 4000;

// Builds the Lambda handler bound to a composed Router + AuditLogPort, so the same mapping is
// testable with fakes and the production entry just supplies real adapters.
export function makeApiGatewayHandler(
  router: Router,
  auditLog: AuditLogPort,
): (event: ApiGatewayProxyEvent) => Promise<ApiGatewayProxyResult> {
  return async (event) => {
    // API Gateway may base64-encode the body; decode before parsing.
    let raw: string;
    try {
      raw = event.body == null ? '' : event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    } catch {
      return json(400, { error: 'invalid body encoding', kind: 'request/malformed' });
    }
    // Parse defensively — a malformed body is a 400, not a 500.
    let parsed: unknown;
    try {
      parsed = raw === '' ? {} : JSON.parse(raw);
    } catch {
      return json(400, { error: 'invalid JSON body', kind: 'request/malformed' });
    }
    // Must be a non-null object before reading fields: JSON.parse of "null"/"1"/'"x"' yields a
    // non-object, and `null.text` would throw a 500 (Codex MEDIUM).
    if (typeof parsed !== 'object' || parsed === null) {
      return json(400, { error: 'body must be a JSON object', kind: 'request/malformed' });
    }
    const fields = parsed as { text?: unknown; idempotencyKey?: unknown };
    if (typeof fields.text !== 'string' || fields.text.trim() === '') {
      return json(400, { error: 'missing required field: text', kind: 'request/malformed' });
    }
    if (fields.text.length > MAX_QUERY_CHARS) {
      // Reject oversized input as 400 here rather than letting it hit Bedrock and surface as 502.
      return json(400, { error: `text exceeds ${MAX_QUERY_CHARS} characters`, kind: 'request/malformed' });
    }

    // Idempotency key guards the org-wide cost counter against retries (B1). It MUST be a stable,
    // client-supplied value (header or body) — a per-request id can't dedupe retries, so there is
    // deliberately no server-generated fallback: absent key -> 400.
    const idempotencyKey = (
      header(event, 'x-idempotency-key') ??
      (typeof fields.idempotencyKey === 'string' ? fields.idempotencyKey : '')
    ).trim();
    if (idempotencyKey === '') {
      return json(400, { error: 'missing idempotency key', kind: 'request/malformed' });
    }
    if (idempotencyKey.length > 256) {
      return json(400, { error: 'idempotency key too long', kind: 'request/malformed' });
    }

    const req: QueryRequest = {
      text: fields.text,
      sourceIp: event.requestContext?.identity?.sourceIp,
      idempotencyKey,
    };
    const response = await handleQuery(router, auditLog, req);
    return json(response.status, response.body);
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

function json(statusCode: number, body: unknown): ApiGatewayProxyResult {
  return { statusCode, headers: JSON_HEADERS, body: JSON.stringify(body) };
}
