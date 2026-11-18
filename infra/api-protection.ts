// API protection modes for the /query REST API (ticket 52, D-63). This registry is the ONE place a
// mode is added: the construct, the stack context reader and the deployment-config validator all
// derive from it. Only `none` exists today (the public API of ADR-0019); the target account's mode
// is unknown until the deployer-side answers arrive, so a second mode is a follow-up ticket.
import type { RestApiProps } from 'aws-cdk-lib/aws-apigateway';
import type { Construct } from 'constructs';

// What a mode contributes to the RestApi. A mode that needs an authorizer, a resource policy or a
// private endpoint type returns it here (given the construct scope for any helper resources).
type ApiProtection = (scope: Construct) => Partial<RestApiProps>;

const MODES = {
  none: () => ({}), // no policy, no authorizer: public by owner decision (ADR-0019)
} as const satisfies Record<string, ApiProtection>;

export type ApiProtectionMode = keyof typeof MODES;
export const API_PROTECTION_MODES = Object.keys(MODES) as ApiProtectionMode[];
export const DEFAULT_API_PROTECTION: ApiProtectionMode = 'none';

// Unset means the default; anything else must be an allowed mode. Fails synth with the allowed list.
export function parseApiProtection(value: unknown, name = 'apiProtection'): ApiProtectionMode {
  if (value === undefined) return DEFAULT_API_PROTECTION;
  if (typeof value === 'string' && (API_PROTECTION_MODES as string[]).includes(value)) return value as ApiProtectionMode;
  throw new Error(`${name} ${JSON.stringify(value)} is not an allowed mode (allowed: ${API_PROTECTION_MODES.join(', ')})`);
}

export function apiProtectionProps(mode: ApiProtectionMode, scope: Construct): Partial<RestApiProps> {
  return (MODES as Record<ApiProtectionMode, ApiProtection>)[mode](scope);
}
