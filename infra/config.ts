// Shared infra configuration parsing + constants, used by the ADR-0017 IngestionStack/RetrievalStack
// pair (the legacy RagStack was deleted, D-109). Extracted from app.ts so both stack files validate
// context the same way - an origin or cap accepted by one stack must never be rejected by another.
// Must not import aws-cdk-lib: the circuit-breaker Lambda bundles this file.
import unitPricesFile from '../deployment/unit-prices.json' with { type: 'json' };

export const ENV = { region: 'eu-west-1' } as const; // AGENTS.md rule 1: eu-west-1 only

export interface ModelUnitPrice {
  readonly inputUsdPerMillion: number;
  readonly outputUsdPerMillion: number;
}

// Unit prices for the dashboard cost widgets (ticket 75, D-153), from deployment/unit-prices.json.
// Checked here so a typo in the file fails synth instead of drawing a wrong cost.
export function unitPrices(): { readonly models: Readonly<Record<string, ModelUnitPrice>> } {
  const models: unknown = (unitPricesFile as { models?: unknown }).models;
  if (!models || typeof models !== 'object') throw new Error('deployment/unit-prices.json: "models" must be an object');
  for (const [key, value] of Object.entries(models)) {
    for (const field of ['inputUsdPerMillion', 'outputUsdPerMillion'] as const) {
      const n = (value as Partial<ModelUnitPrice>)[field];
      if (typeof n !== 'number' || !(n > 0)) throw new Error(`deployment/unit-prices.json: ${key}.${field} must be a positive number`);
    }
  }
  return { models: models as Record<string, ModelUnitPrice> };
}

// The unit-prices.json key of a model ARN: the part after the last '/', for example
// 'eu.anthropic.claude-haiku-4-5-20251001-v1:0'. An application inference profile ARN names no
// model, so it has no key.
export function priceKeyOf(modelArn: string): string | undefined {
  if (modelArn.includes(':application-inference-profile/')) return undefined;
  return modelArn.split('/').pop() || undefined;
}

// A 12-digit AWS account ID. One definition for the deploy config, the deploy script and the breaker.
export const ACCOUNT_ID = /^\d{12}$/;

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
// D-177: 40 a day, the dev value. Only dev deploys use this default: production must set dailyCap
// (deployment/production.json, 125, D-147).
export const DEFAULT_DAILY_CAP = 40;
// D-178: the monthly budget a deploy gets without context `monthlyBudgetUsd`. It covers a month at
// DEFAULT_DAILY_CAP by the DEPLOYER.md rule (40 x 30 x 0.07 = 84). 100 % ACTUAL trips the kill switch (D-84).
export const DEFAULT_MONTHLY_BUDGET_USD = 84;

// Term the circuit-breaker Lambda logs when it ENGAGES the kill-switch, and the term the
// CloudWatch metric filter in CostControlConstruct greps its log group for. Shared here so both
// sides are compile-time coupled - a rename cannot silently unhook the alert from the event.
export const KILL_SWITCH_ENGAGED_LOG_EVENT = 'RAG_KILL_SWITCH_ENGAGED';

// Logged by the circuit-breaker when a delivery is not a recognisable Budgets notification, so the
// kill-switch did not engage and nothing errored (D-97). A metric filter in CostControlConstruct
// alarms on it; both sides import this constant.
export const BREAKER_UNRECOGNISED_LOG_EVENT = 'RAG_BREAKER_UNRECOGNISED';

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
export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = [];
export const CORPUS_PREFIX = 'gitlab/'; // KB data sources crawl this; ingestion-state/ stays outside it
export const CONFLUENCE_PREFIX = 'confluence/';
// Everything the KB data sources index. ingestion-state/ (sync state) deliberately stays OUTSIDE this list.
export const INDEXED_PREFIXES = [CORPUS_PREFIX, CONFLUENCE_PREFIX] as const;

// Data residency for model calls: prompts carry retrieved document text. A geography-prefixed
// inference profile (`global.`, `us.`, `apac.` ...) routes outside the EU; only `eu.` stays inside it.
// Un-prefixed ids (in-region profiles, foundation models) are left to the region checks.
// The 6 EU Regions the `eu.` inference profile routes to (read live 2026-11-18, D-164). The query
// role grants foundation-model invocation only in these Regions, not in `*`.
export const EU_INFERENCE_REGIONS = [
  'eu-north-1',
  'eu-west-3',
  'eu-south-1',
  'eu-south-2',
  'eu-west-1',
  'eu-central-1',
] as const;

export function assertEuModelArn(arn: string, name: string): void {
  const profile = /:inference-profile\/([a-z-]+)\.[a-z0-9-]+\.[^/]+$/.exec(arn); // <geo>.<provider>.<model>
  if (profile && profile[1] !== 'eu') {
    throw new Error(`${name} must stay in the EU: use an eu. inference profile, not ${profile[1]}. (got ${arn})`);
  }
}

// The KB embedding model (context `embeddingModelArn`, ticket 26, D-104). Ingestion sends every
// document chunk to it, so it must be a foundation model in the stack's own region: an embedding
// call does not go through an inference profile. Unset -> undefined, and the construct uses its default.
export function parseEmbeddingModelArn(value: unknown, name = 'embeddingModelArn'): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const arn = String(value).trim();
  if (!new RegExp(`^arn:aws:bedrock:${ENV.region}::foundation-model/[^/]+$`).test(arn)) {
    throw new Error(`${name} must be a Bedrock foundation-model ARN in ${ENV.region} (got ${JSON.stringify(value)})`);
  }
  return arn;
}

export function parseOptionalUnitInterval(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  // Zero is excluded, not merely out of taste: AWS contextual grounding BLOCKS content scoring
  // BELOW the threshold, so 0 blocks nothing while the guardrail still reports action BLOCK and
  // enabled true. The protection reads as configured and is gone - AGENTS.md rule 5 made vacuous by a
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

// D-75: an index older than this many hours is reported `stale` on every /query response. 48h is
// two missed sync days. It never blocks answering; only the operator pause does.
export const DEFAULT_INDEX_WARN_AFTER_HOURS = 48;

export function parseIndexWarnAfterHours(value: unknown): number {
  return parseOptionalPositiveInteger(value, 'indexWarnAfterHours') ?? DEFAULT_INDEX_WARN_AFTER_HOURS;
}

// D-57 generation settings. Temperature accepts 0 (deterministic) through 1 inclusive, so this is
// NOT parseOptionalUnitInterval (which rejects 0 on purpose). Unset -> the documented default.
export const DEFAULT_GENERATION_TEMPERATURE = 0.2;
export const DEFAULT_GENERATION_MAX_TOKENS = 800;
// The D-57 range for generationMaxTokens: an integer from 64 to 4096.
const GENERATION_MAX_TOKENS_MIN = 64;
const GENERATION_MAX_TOKENS_MAX = 4096;

export function parseGenerationTemperature(value: unknown): number {
  if (value === undefined || value === null || value === '') return DEFAULT_GENERATION_TEMPERATURE;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(n) || n < 0 || n > 1) {
    throw new Error(`generationTemperature must be a number from 0 to 1 inclusive (got ${JSON.stringify(value)})`);
  }
  return n;
}

export function parseGenerationMaxTokens(value: unknown): number {
  if (value === undefined || value === null || value === '') return DEFAULT_GENERATION_MAX_TOKENS;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n < GENERATION_MAX_TOKENS_MIN || n > GENERATION_MAX_TOKENS_MAX) {
    throw new Error(`generationMaxTokens must be an integer from 64 to 4096 (got ${JSON.stringify(value)})`);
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
export function parseBoolean(value: unknown, fallback: boolean, name = 'boolean config'): boolean {
  if (value === undefined || value === null || value === '') return fallback;
  if (value === true || String(value).trim().toLowerCase() === 'true') return true;
  if (value === false || String(value).trim().toLowerCase() === 'false') return false;
  throw new Error(`${name} must be true or false (got ${JSON.stringify(value)})`);
}

// An optional `on`/`off` context switch: unset stays undefined so the code default applies.
export function parseOnOff(value: unknown, name: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (value === 'on') return true;
  if (value === 'off') return false;
  throw new Error(`${name} context must be on or off (got ${JSON.stringify(value)})`);
}

// Context `queryApiMigration` (D-169): `regional-first` is deploy 1 of 2 for an API that is still EDGE.
// API Gateway refuses the endpoint type and the enhanced security policy in 1 update. Unset = end state.
export function parseQueryApiMigration(value: unknown): 'regional-first' | undefined {
  if (value === undefined || value === '') return undefined;
  if (value === 'regional-first') return value;
  throw new Error(`queryApiMigration must be "regional-first" or unset (got ${JSON.stringify(value)})`);
}

export function parsePositiveInteger(value: unknown, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${name} config must be a positive integer (got ${JSON.stringify(value)})`);
  }
  return n;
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
