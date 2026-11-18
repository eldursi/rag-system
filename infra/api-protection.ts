// API protection modes for the /query REST API (ticket 52, D-63). This registry is the ONE place a
// mode is added: the construct, the stack context reader and the deployment-config validator all
// derive from it. Two modes exist (ADR-0020, D-95):
//   - `none` (default): the public API of ADR-0019;
//   - `secret-header`: the query Lambda accepts a request only when `x-rag-proxy-secret` equals a
//     Secrets Manager secret this mode creates; the operator sets the value in AWS and in the
//     Backstage backend plugin (`rag.proxySecret`). It is the control for anonymous cap exhaustion.
// The target account's own pattern (for example IAM or a private API) may still need a third mode.
import type { RestApiProps } from 'aws-cdk-lib/aws-apigateway';
import { Secret, type ISecret } from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';

// What a mode contributes. `restApi`: an authorizer, a resource policy or a private endpoint type
// for the RestApi. `proxySecret`: a secret the query Lambda must find in `x-rag-proxy-secret`; the
// construct wires its ARN, the read grant and the secrets extension (given the construct scope).
export interface ApiProtection {
  readonly restApi: Partial<RestApiProps>;
  readonly proxySecret?: ISecret;
}

const MODES = {
  none: () => ({ restApi: {} }), // no policy, no authorizer: public by owner decision (ADR-0019)
  'secret-header': (scope: Construct) => ({
    restApi: {},
    // Logical id `ProxySecret`. CDK fills it with a random value; the operator may keep that value
    // or replace it with put-secret-value, then sets the same value as `rag.proxySecret` in Backstage.
    proxySecret: new Secret(scope, 'ProxySecret', {
      description: 'RAG API proxy secret: the x-rag-proxy-secret header value (apiProtection secret-header, ADR-0020)',
    }),
  }),
} as const satisfies Record<string, (scope: Construct) => ApiProtection>;

export type ApiProtectionMode = keyof typeof MODES;
export const API_PROTECTION_MODES = Object.keys(MODES) as ApiProtectionMode[];
export const DEFAULT_API_PROTECTION: ApiProtectionMode = 'none';

// Unset means the default; anything else must be an allowed mode. Fails synth with the allowed list.
export function parseApiProtection(value: unknown, name = 'apiProtection'): ApiProtectionMode {
  if (value === undefined) return DEFAULT_API_PROTECTION;
  if (typeof value === 'string' && (API_PROTECTION_MODES as string[]).includes(value)) return value as ApiProtectionMode;
  throw new Error(`${name} ${JSON.stringify(value)} is not an allowed mode (allowed: ${API_PROTECTION_MODES.join(', ')})`);
}

export function apiProtection(mode: ApiProtectionMode, scope: Construct): ApiProtection {
  return (MODES as Record<ApiProtectionMode, (scope: Construct) => ApiProtection>)[mode](scope);
}
