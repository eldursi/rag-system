// Shared infra configuration parsing + constants, used by RagStack (legacy single stack) and the
// ADR-0017 IngestionStack/RetrievalStack pair. Extracted from app.ts so both stack files validate
// context the same way - a CIDR or cap accepted by one stack must never be rejected by another.
import { isIP } from 'node:net';

export const ENV = { region: 'eu-west-1' } as const; // invariant #1: eu-west-1 only

// Day-one query ceiling per day, org-wide. DELIBERATELY CONSERVATIVE, and deliberately low.
//
// The previous value (2000) was calibrated against flat per-request MANAGED pricing. That
// calibration no longer holds: the same cap is now attached to a TOKEN-METERED path on a more
// expensive model, so 2000 calls is an unknown - and potentially very large - bill rather than a
// known one. 10 is a day-one number chosen to be obviously safe while the first week's real
// token-cost measurements are collected; raise it from measurements, not from guesswork.
//
// BEFORE RAISING / BEFORE ANY ALL-EMPLOYEE ANNOUNCEMENT: this cap is a CLIFF, not a throttle, and
// there is no per-caller fairness anywhere in the path (ADR-0005: no per-team logic). One user, or
// one loop, consumes the whole day's allowance and every other caller gets refused until midnight
// UTC. Announcing the service to everyone while the cap is both low and unfair turns a cost control
// into a self-inflicted outage. Raise it (and revisit fairness) first.
export const DEFAULT_DAILY_CAP = 10;

// Term the circuit-breaker Lambda logs when it ENGAGES the kill-switch, and the term the
// CloudWatch metric filter in CostControlConstruct greps its log group for. Shared here so both
// sides are compile-time coupled - a rename cannot silently unhook the alert from the event.
export const KILL_SWITCH_ENGAGED_LOG_EVENT = 'RAG_KILL_SWITCH_ENGAGED';

// Cost-allocation tag stamped on every resource in this app (see buildApp) and used to SCOPE the
// daily Budget to this project's own spend. project-agent shares this AWS account (decision-log
// D-21); an UNFILTERED cost budget counts its spend too, so project-agent could trip THIS project's
// kill-switch and take /query offline. The filter is what keeps the two independent.
//
// PREREQUISITE, and it fails silently: `project` must be activated as a cost-allocation tag in the
// Billing console (Billing > Cost allocation tags > User-defined). Until it is activated, the
// filter matches NO spend and the budget never fires - the money backstop is inert rather than
// wrong-but-loud. Activation applies only to usage recorded after it is switched on, and can take
// up to 24h. Verify with a scoped Cost Explorer query before relying on the breaker.
export const COST_TAG_KEY = 'project';
export const COST_TAG_VALUE = 'rag-system';
// AWS Budgets tag-filter grammar: `user:<TagKey>$<TagValue>`.
export const COST_TAG_FILTER = `user:${COST_TAG_KEY}$${COST_TAG_VALUE}`;
// RFC 5737 TEST-NET range: closed-by-default placeholder until real office/VPN CIDRs are supplied.
export const DEFAULT_ALLOWED_CIDRS = ['203.0.113.0/24'] as const;
export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = [];
export const CORPUS_PREFIX = 'gitlab/'; // KB data sources crawl this; ingestion-state/ stays outside it
// Everything the KB data sources index. confluence-attachments/ (raw images/PDFs awaiting BDA
// text extraction) and ingestion-state/ (manifests) deliberately stay OUTSIDE this list.
export const INDEXED_PREFIXES = ['gitlab/', 'confluence/'] as const;

// Data residency for model calls: prompts carry retrieved document text. A geography-prefixed
// inference profile (`global.`, `us.`, `apac.` ...) routes outside the EU; only `eu.` stays inside it.
// Un-prefixed ids (in-region profiles, foundation models) are left to the region checks.
export function assertEuModelArn(arn: string, name: string): void {
  const profile = /:inference-profile\/([a-z-]+)\.[a-z0-9-]+\.[^/]+$/.exec(arn); // <geo>.<provider>.<model>
  if (profile && profile[1] !== 'eu') {
    throw new Error(`${name} must stay in the EU: use an eu. inference profile, not ${profile[1]}. (got ${arn})`);
  }
}

export function parseOptionalUnitInterval(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  // Zero is excluded, not merely out of taste: AWS contextual grounding BLOCKS content scoring
  // BELOW the threshold, so 0 blocks nothing while the guardrail still reports action BLOCK and
  // enabled true. The protection reads as configured and is gone - invariant #6 made vacuous by a
  // number. `general-use-gate.mjs` already rejects a quality bar of 0 for the identical reason
  // ("an endorsement with no requirement at all"), and calls that the minimal honest tightening:
  // it refuses "no requirement" without inventing what the requirement should be. Same here - any
  // floor above 0 would be this parser choosing the policy, which is ADR-0008's call.
  if (!Number.isFinite(n) || n <= 0 || n > 1) {
    throw new Error(`groundingThreshold must be a number in (0, 1] - 0 disables grounding while looking enabled (got ${JSON.stringify(value)})`);
  }
  return n;
}

// Optional twin of parsePositiveInteger, for context knobs that fall back to an ADAPTER default
// rather than a config one - so "unset" must stay undefined instead of being materialised here.
// `numberOfResults` used an inline `Number.isFinite(...)` ternary, which admitted 0, negatives and
// fractions: 0 retrieves nothing, so every query refuses and the system reads as broken rather than
// misconfigured. Same failure shape as D-23, from a different knob.
export function parseOptionalPositiveInteger(value: unknown, name: string): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${name} must be a positive integer (got ${JSON.stringify(value)})`);
  }
  return n;
}

export function parseCsv(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const parts = Array.isArray(value) ? value : String(value).split(',');
  return parts.map((v) => String(v).trim()).filter((v) => v.length > 0);
}

// Boolean context is opt-in: omitted means the supplied fallback. Accept only explicit boolean
// spellings so a typo cannot silently enable a data-capture path.
export function parseBoolean(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null || value === '') return fallback;
  if (value === true || String(value).trim().toLowerCase() === 'true') return true;
  if (value === false || String(value).trim().toLowerCase() === 'false') return false;
  throw new Error(`boolean config must be true or false (got ${JSON.stringify(value)})`);
}

export function parsePositiveInteger(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`dailyCap config must be a positive integer (got ${JSON.stringify(value)})`);
  }
  return n;
}

export function parseCidrs(value: unknown, fallback: readonly string[]): string[] {
  if (value === undefined) return [...fallback];
  const cidrs = Array.isArray(value) ? value : String(value).split(',');
  const cleaned = cidrs.map((v) => String(v).trim()).filter((v) => v.length > 0);
  if (cleaned.length === 0) {
    throw new Error('allowedCidrs config must contain at least one CIDR');
  }
  for (const cidr of cleaned) {
    assertValidCidr(cidr);
  }
  return cleaned;
}

// Direct browser access is opt-in. A value must be a bare http(s) origin; paths, credentials and
// wildcards would make a precise CORS/admission policy impossible to reason about.
export function parseOrigins(value: unknown, fallback: readonly string[] = DEFAULT_ALLOWED_ORIGINS): string[] {
  if (value === undefined) return [...fallback];
  return [...new Set(parseCsv(value).map((raw) => {
    let url: URL;
    try { url = new URL(raw); } catch {
      throw new Error(`allowedOrigins entries must be absolute http(s) origins (got ${JSON.stringify(raw)})`);
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash || raw.includes('*')) {
      throw new Error(`allowedOrigins entries must be bare http(s) origins without wildcards (got ${JSON.stringify(raw)})`);
    }
    return url.origin;
  }))];
}

function assertValidCidr(cidr: string): void {
  const [address, prefix, extra] = cidr.split('/');
  if (!address || prefix === undefined || extra !== undefined) {
    throw new Error(`allowedCidrs entries must be CIDR ranges (got ${JSON.stringify(cidr)})`);
  }
  const version = isIP(address);
  if (version === 0 || !/^\d+$/.test(prefix)) {
    throw new Error(`allowedCidrs entries must be valid CIDR ranges (got ${JSON.stringify(cidr)})`);
  }
  const prefixLength = Number(prefix);
  const maxPrefix = version === 4 ? 32 : 128;
  if (prefixLength < 0 || prefixLength > maxPrefix) {
    throw new Error(`allowedCidrs prefix is out of range (got ${JSON.stringify(cidr)})`);
  }
  if (prefixLength === 0) {
    throw new Error(`allowedCidrs must not include a global /0 range (got ${JSON.stringify(cidr)})`);
  }
}
