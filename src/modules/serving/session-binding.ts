// Session binding (D-122, Codex review H1): a conversation session belongs to the user who started it.
//
// In API mode `secret-header` only the Backstage backend plugin holds the proxy secret, so only it
// can call the API. The plugin sets `x-rag-user` from the signed-in Backstage user (D-93). So in that
// mode the edge can trust `x-rag-user` and builds a SessionBinding from it and the proxy secret.
//
// The caller then never sees Bedrock's raw session id. It gets a sealed token: the id plus an HMAC
// (a keyed hash only the holder of the key can compute) over the owner and the id. A token sealed for
// another owner, a tampered token, a raw id, or a token sealed under a replaced secret does not open.
// The turn then starts a new session (fail soft); the audit record counts it.
//
// In mode `none` the API is public and anyone can send any `x-rag-user`, so there is no binding
// and per-user session privacy is impossible there (ADR-0019 accepted risk, D-122).
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export interface SessionBinding {
  // Who asks: the `x-rag-user` value (a SHA-256 of the Backstage user entity ref), or '' when absent.
  readonly owner: string;
  // The proxy secret value. The sealing key is derived from it with a fixed label, so the secret
  // itself never signs anything directly.
  readonly secret: string;
}

// '~' is outside Bedrock's session id alphabet (`[0-9a-zA-Z._:-]`), so the split is unambiguous.
const SEPARATOR = '~';
const KEY_LABEL = 'rag-session-binding-v1';

function seal(sessionId: string, { owner, secret }: SessionBinding): string {
  const key = createHmac('sha256', secret).update(KEY_LABEL).digest();
  // JSON keeps the 2 fields apart whatever characters the owner holds.
  return createHmac('sha256', key).update(JSON.stringify([owner, sessionId])).digest('hex');
}

// The token the caller gets back instead of the raw session id.
export function sealSession(sessionId: string, binding: SessionBinding): string {
  return `${sessionId}${SEPARATOR}${seal(sessionId, binding)}`;
}

// The Bedrock session id inside a token sealed for this owner under this secret; otherwise undefined.
export function openSession(token: string, binding: SessionBinding): string | undefined {
  const at = token.lastIndexOf(SEPARATOR);
  if (at <= 0) return undefined;
  const sessionId = token.slice(0, at);
  const given = Buffer.from(token.slice(at + 1), 'utf8');
  const expected = Buffer.from(seal(sessionId, binding), 'utf8');
  return given.length === expected.length && timingSafeEqual(given, expected) ? sessionId : undefined;
}

// The audit value for a session: the lowercase hex SHA-256 of Bedrock's id. It groups the turns of
// one conversation, and it cannot be sent back to continue it. Unkeyed on purpose (D-122): Bedrock
// creates the id, so it is not a guessable value, and an operator can hash an id a user reports.
export function sessionHash(sessionId: string): string {
  return createHash('sha256').update(sessionId, 'utf8').digest('hex');
}
