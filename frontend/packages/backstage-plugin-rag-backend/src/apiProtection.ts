/**
 * The apiProtection seam (D-92): how the plugin proves itself to the RAG API.
 *
 * It mirrors the API's own `apiProtection` switch (D-63, `infra/api-protection.ts`). Only `none`
 * exists: the API is public (ADR-0019), so the plugin adds nothing. Two candidate modes are known,
 * and each needs its own ADR plus a D-63 follow-up before it is built:
 *   - a secret header whose value comes from a Backstage secret;
 *   - IAM SigV4 signing of the request.
 * A new mode adds its name to `API_PROTECTION_MODES` and its headers to `protectRequest`.
 */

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

/** Adds the headers the mode needs to an outgoing request. Mode `none` adds nothing. */
export function protectRequest(mode: ApiProtectionMode, headers: Record<string, string>): Record<string, string> {
  switch (mode) {
    case 'none':
      return headers;
  }
}
