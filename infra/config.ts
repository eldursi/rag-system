// Shared context parsers and constants, so both stacks and the production config validate a value
// the same way. Must not import aws-cdk-lib: the Budget watcher Lambda bundles this file.
import unitPricesFile from '../deployment/unit-prices.json' with { type: 'json' };

export const ENV = { region: 'eu-west-1' } as const; // AGENTS.md rule 1: eu-west-1 only

export interface ModelUnitPrice {
  readonly inputUsdPerMillion: number;
  readonly outputUsdPerMillion: number;
}

// Unit prices for the dashboard cost widgets, from deployment/unit-prices.json.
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

// A 12-digit AWS account ID. One definition for the deploy config, the deploy script and the Budget watcher.
export const ACCOUNT_ID = /^\d{12}$/;

// The org-wide question cap per day when context `dailyCap` is unset; only dev deploys use it
// (production sets dailyCap in deployment/production.json). The cap is a cliff, not a throttle: there
// is no per-caller fairness (ADR-0005), so 1 user or 1 loop can spend the whole day for everyone.
export const DEFAULT_DAILY_CAP = 40;
// The monthly budget without context `monthlyBudgetUsd`: a month at DEFAULT_DAILY_CAP by the
// DEPLOYER.md rule (40 x 30 x 0.07 = 84). 100 % ACTUAL trips the Spend stop.
export const DEFAULT_MONTHLY_BUDGET_USD = 84;
// The alert-only daily budget without context `dailyBudgetUsd`.
export const DEFAULT_DAILY_BUDGET_USD = 20;

// Term the Budget watcher Lambda logs when it ENGAGES the Spend stop, and the term the
// CloudWatch metric filter in CostControlConstruct greps its log group for. Shared here so both
// sides are compile-time coupled - a rename cannot silently unhook the alert from the event.
export const SPEND_STOP_SET_LOG_EVENT = 'RAG_SPEND_STOP_SET';

// Logged by the Budget watcher when a delivery is not a recognisable Budgets notification, so the
// Spend stop did not engage and nothing errored. A metric filter in CostControlConstruct alarms on
// it; both sides import this constant.
export const BUDGET_WATCHER_UNRECOGNISED_LOG_EVENT = 'RAG_BUDGET_WATCHER_UNRECOGNISED';

// Cost-allocation tag stamped on every resource in this app (see buildApp) and used to scope both
// budgets to this project's own spend. An unfiltered budget counts every project in the account, so
// another project could trip this Spend stop and take /query offline.
//
// PREREQUISITE, and it fails silently: `project` must be activated as a cost-allocation tag in the
// Billing console (Billing > Cost allocation tags > User-defined). Until it is activated, the
// filter matches NO spend and the budget never fires - the money backstop is inert rather than
// wrong-but-loud. Activation applies only to usage recorded after it is switched on, and can take
// up to 24h. Verify with a scoped Cost Explorer query before relying on the Budget watcher.
export const COST_TAG_KEY = 'project';
export const COST_TAG_VALUE = 'rag-system';
// AWS Budgets tag-filter grammar: `user:<TagKey>$<TagValue>`.
export const COST_TAG_FILTER = `user:${COST_TAG_KEY}$${COST_TAG_VALUE}`;
export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = [];
export const CORPUS_PREFIX = 'gitlab/';
export const CONFLUENCE_PREFIX = 'confluence/';
// Everything the KB data sources index. ingestion-state/ (sync state) stays outside this list.
export const INDEXED_PREFIXES = [CORPUS_PREFIX, CONFLUENCE_PREFIX] as const;

// EU only for model calls: prompts carry retrieved document text. A geography-prefixed
// inference profile (`global.`, `us.`, `apac.` ...) routes outside the EU; only `eu.` stays inside it.
// Un-prefixed ids (in-region profiles, foundation models) are left to the region checks.
// The 6 EU Regions the `eu.` inference profile routes to (D-164). The query
// role grants foundation-model invocation only in these Regions, not in `*`, and the deploy-time
// model Region check (infra/model-region-check.ts) refuses any other model destination (D-204).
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

// The KB embedding model (context `embeddingModelArn`). Ingestion sends every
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

// A number in (0, 1]. Zero is refused: contextual grounding blocks content scoring below the
// threshold, so 0 blocks nothing while the guardrail still reports BLOCK and enabled. Any floor above
// 0 is a policy choice for ADR-0008, not for this parser.
export function parseOptionalUnitInterval(value: unknown, name = 'groundingThreshold'): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(n) || n <= 0 || n > 1) {
    throw new Error(`${name} must be a number in (0, 1] - 0 disables grounding while looking enabled (got ${JSON.stringify(value)})`);
  }
  return n;
}

// Optional twin of parsePositiveInteger, for knobs that fall back to an implementation default, so "unset"
// stays undefined. 0, negatives and fractions are refused: `numberOfResults=0` retrieves nothing and
// every question would refuse.
export function parseOptionalPositiveInteger(value: unknown, name: string): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${name} must be a positive integer (got ${JSON.stringify(value)})`);
  }
  return n;
}

// An index older than this many hours is reported `stale` on every /query response. It never
// blocks answering; only the Content pause does.
export const DEFAULT_INDEX_WARN_AFTER_HOURS = 48;

export function parseIndexWarnAfterHours(value: unknown): number {
  return parseOptionalPositiveInteger(value, 'indexWarnAfterHours') ?? DEFAULT_INDEX_WARN_AFTER_HOURS;
}

// Generation settings. Temperature accepts 0 (deterministic) through 1 inclusive, so this is not
// parseOptionalUnitInterval (which refuses 0 on purpose). Unset -> the default.
export const DEFAULT_GENERATION_TEMPERATURE = 0.2;
export const DEFAULT_GENERATION_MAX_TOKENS = 800;
// generationMaxTokens: an integer from 64 to 4096.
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

// Context `queryApiMigration`: `regional-first` is deploy 1 of 2 for an API that is still EDGE (D-169).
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
