/**
 * The apiProtection seam (D-92): how the plugin proves itself to the RAG API.
 *
 * It mirrors the API's own `apiProtection` switch (D-63, `infra/api-protection.ts`):
 *   - API mode `none` (ADR-0019): the API is public, so the plugin adds nothing.
 *   - API mode `secret-header` (ADR-0020, D-95): the plugin sends `x-rag-proxy-secret` with the
 *     value of `rag.proxySecret`, a Backstage secret. The header is sent whenever that value is
 *     set, so it needs no `rag.apiProtection.mode` of its own.
 * One candidate mode is still unbuilt and needs its own ADR plus a D-63 follow-up: IAM SigV4
 * signing of the request. A new mode adds its name to `API_PROTECTION_MODES` and its headers to
 * `protectRequest`.
 */

/** The header the API's secret-header mode checks (ADR-0020). */
export const PROXY_SECRET_HEADER = 'x-rag-proxy-secret';

/**
 * The conversation header (ticket 70, D-120): the session id the last answer returned. It lives in
 * this file because D-92 keeps every change to outgoing headers here. The plugin copies it from the
 * browser request on `/query` only, and never logs it. In API mode `secret-header` the API binds the
 * session to `x-rag-user`, so another user's id starts a new session (D-122). In mode `none`
 * whoever holds the id can continue that conversation.
 */
export const SESSION_HEADER = 'x-rag-session-id';

/** The caller header: a SHA-256 of the signed-in Backstage user entity ref, correlation only (D-93). */
export const USER_HEADER = 'x-rag-user';

/** The caller's correlation key, copied from the browser request on `/query` only (ADR-0007). */
export const IDEMPOTENCY_HEADER = 'x-idempotency-key';

/** Adds the browser's session id to an outgoing `/query` request; an absent or empty one adds nothing. */
export function withSessionHeader(headers: Record<string, string>, sessionId: string | undefined): Record<string, string> {
  return sessionId ? { ...headers, [SESSION_HEADER]: sessionId } : headers;
}

/** The allowed values of `rag.apiProtection.mode`. */
export const API_PROTECTION_MODES = ['none'] as const;

/** One allowed value of `rag.apiProtection.mode`. */
export type ApiProtectionMode = (typeof API_PROTECTION_MODES)[number];

/** Checks a configured mode at plugin start. An unknown mode throws with the allowed list. */
export function parseApiProtectionMode(value: string | undefined): ApiProtectionMode {
  const mode = value ?? 'none';
  if (!(API_PROTECTION_MODES as readonly string[]).includes(mode)) {
    throw new Error(
      `rag.apiProtection.mode "${mode}" is not supported (allowed: ${API_PROTECTION_MODES.join(', ')})`,
    );
  }
  return mode as ApiProtectionMode;
}

/**
 * Adds the headers the mode needs to an outgoing request: the proxy secret when one is configured.
 * Mode `none` adds nothing else.
 */
export function protectRequest(
  mode: ApiProtectionMode,
  headers: Record<string, string>,
  proxySecret?: string,
): Record<string, string> {
  const withSecret = proxySecret ? { ...headers, [PROXY_SECRET_HEADER]: proxySecret } : headers;
  switch (mode) {
    case 'none':
      return withSecret;
  }
}
