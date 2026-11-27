// QueryApiConstruct: the /query edge (tickets #4/#6/#7) - a Bedrock Guardrail (contextual
// grounding, BLOCK-only, ADR-0008), the query Lambda (the composed app), and an API Gateway REST
// API that is deliberately public and unauthenticated (ADR-0019; the IP
// allowlist was removed). Backstage is the intended route, not an enforced boundary.
//
// Ownership: instantiated once, by RagRetrievalStack (infra/retrieval-stack.ts), the ADR-0016
// split. One engine: the classic KB on S3 Vectors (ADR-0017). The managed-KB engine was removed (D-127).
import { createHash } from 'node:crypto';
import { Duration, Stack } from 'aws-cdk-lib';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { Runtime, Function as LambdaFunction, Code, Tracing, ParamsAndSecretsLayerVersion, ParamsAndSecretsVersions } from 'aws-cdk-lib/aws-lambda';
import { CfnGuardrail, CfnGuardrailVersion } from 'aws-cdk-lib/aws-bedrock';
import { RestApi, CfnRestApi, EndpointType, LambdaIntegration, AuthorizationType, Cors, AccessLogFormat, LogGroupLogDestination, ResponseType } from 'aws-cdk-lib/aws-apigateway';
import { PolicyStatement, Effect } from 'aws-cdk-lib/aws-iam';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { ILogGroup } from 'aws-cdk-lib/aws-logs';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { resolveGenerationPromptTemplate } from '../../src/adapters/bedrock/s3-vectors-retrieval.js';
import { IDEMPOTENCY_HEADER, SESSION_HEADER } from '../../src/adapters/serving/lambda-handler.js';
import { dirname, join } from 'node:path';
import { opsLogGroup } from './log-retention.js';
import { opsAlarm } from './ops-alarm.js';
import { apiProtection, parseApiProtection } from '../api-protection.js';
import { DEFAULT_INDEX_WARN_AFTER_HOURS, ENV, EU_INFERENCE_REGIONS, parseQueryApiMigration } from '../config.js';
import { guardrailProfileArn, guardrailProfileDestinations } from '../model-residency.js';
import envContract from '../../contracts/query-lambda-env.contract.json' with { type: 'json' };

// The query Lambda environment, written by iterating the env contract (ticket 26, D-104): a
// variable the contract does not list, or a missing required one, fails synth. Undefined values
// are left out, so an optional variable is absent rather than empty.
export function queryLambdaEnvironment(values: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const listed = new Set(envContract.variables.map((v) => v.name));
  const unlisted = Object.keys(values).filter((name) => !listed.has(name));
  if (unlisted.length) throw new Error(`query Lambda env vars not in contracts/query-lambda-env.contract.json: ${unlisted.join(', ')}`);
  const environment: Record<string, string> = {};
  for (const variable of envContract.variables) {
    const value = values[variable.name];
    if (value !== undefined) environment[variable.name] = value;
    else if (variable.presence === 'required') throw new Error(`query Lambda env var ${variable.name} is required by the env contract`);
  }
  return environment;
}

// D-129: checked-in prompt, bundled into the query Lambda. Both placeholders are checked at synth.
const GENERATION_PROMPT_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'prompts', 'generation-prompt.txt');
const GENERATION_PROMPT_NAME = 'generation-prompt.txt';
resolveGenerationPromptTemplate(readFileSync(GENERATION_PROMPT_FILE, 'utf8'));
const ENTRY = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'adapters', 'serving', 'entry.ts');
const UI_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'ui');

// Provisional GROUNDING threshold until the eval harness calibrates it (ADR-0008).
const DEFAULT_GROUNDING_THRESHOLD = 0.7;
// Guardrail safeguard tier (ticket 15, D-99). `classic` stays the default until the owner calibrates
// the grounding threshold on Standard (tickets 13/14); `standard` is opt-in through context.
export type GuardrailTier = 'classic' | 'standard';
export function parseGuardrailTier(value: unknown): GuardrailTier {
  if (value === undefined || value === null || value === '') return 'classic';
  if (value === 'classic' || value === 'standard') return value;
  throw new Error(`guardrailTier must be classic or standard (got ${JSON.stringify(value)})`);
}
// Content filters the input-output guardrail applies to the question (ticket 15). The answer is not
// content-filtered: it is generated from the approved corpus and grounded in the Answer policy.
// VIOLENCE, INSULTS and MISCONDUCT are MEDIUM (D-125): on HIGH they trip on ordinary ops words
// ("kill the process", "attack surface") from employees.
const INPUT_CONTENT_FILTERS = {
  SEXUAL: 'HIGH', HATE: 'HIGH', VIOLENCE: 'MEDIUM', INSULTS: 'MEDIUM', MISCONDUCT: 'MEDIUM',
} as const;
const PROMPT_ATTACK_STRENGTH = 'HIGH';
// PII the input-output guardrail masks in the answer (ANONYMIZE, output only): credentials and
// personal identifiers that have no place in an answer.
const OUTPUT_PII_ENTITIES = [
  'ADDRESS', 'PASSWORD', 'AWS_ACCESS_KEY', 'AWS_SECRET_KEY', 'CREDIT_DEBIT_CARD_NUMBER',
  'UK_NATIONAL_INSURANCE_NUMBER',
] as const;
// NAME is not masked (D-118): team names double as first names and came back as `{NAME}`.
// EMAIL, PHONE and USERNAME are not masked (D-125): employees ask the docs who to contact.
//
// The version description names the tier and a short fingerprint of the policy (D-118): the PII
// list and, since D-125, each content filter as `TYPE=STRENGTH`. `Description` is the only property
// that makes CloudFormation replace the version, so a changed policy must change it, or the old
// version stays live. Order does not matter. Only letters, digits,
// spaces, commas, dots and hyphens are used; the Bedrock limit is 1-200 characters
// (https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-bedrock-guardrailversion.html).
export function ioGuardrailVersionDescription(tier: GuardrailTier, policy: readonly string[]): string {
  const fingerprint = createHash('sha256').update([...policy].sort().join(',')).digest('hex').slice(0, 8);
  return `Input filters and output PII masking, tier ${tier}, policy ${fingerprint}, D-125. New version cut per tier, filter or PII list change.`;
}
// Query Lambda memory. Sized for cold-start CPU (the whole SDK is bundled), not for throughput.
const QUERY_MEMORY_MB = 512;
// Reserved concurrency: bounds blast radius, downstream load and runaway cost (ADR-0007).
const QUERY_RESERVED_CONCURRENCY = 20;
// API Gateway stage throttle, sized to the reserved concurrency (KB-3, D-139, ADR-0019 amendment
// 2026-11-25). Rate = 20 slots / about 6 s per answer = 3 req/s. Burst = half the 20 slots (D-141).
// AWS applies throttles on a best-effort basis: in dev, 40 parallel requests passed a burst of 20 AND
// a burst of 10, so the Lambda throttled and API Gateway returned 500. The stage burst does not stop
// a sudden parallel burst; the Backstage backend's total of 18 and its 1 retry of that 500 do.
// [VERIFY] the p95 of QueryFn Duration after real use, then set rate = 20 / p95. Raise rate and burst
// together with QUERY_RESERVED_CONCURRENCY.
const STAGE_THROTTLE_RATE = 3;
const STAGE_THROTTLE_BURST = 10;
// Error kinds API Gateway itself puts in `body.kind`: the Lambda never sees these requests. Half of
// what `contracts/query-response.contract.json` `errorKinds` pins on the backend side, with the
// Lambda's lists (tests/fitness/query-response-contract.fitness.test.ts, D-143).
export const GATEWAY_ERROR_KINDS = ['request/rate-limited'] as const;
// Errors per 5-minute period before the API 5xx and Lambda-errors alarms page. Not calibrated:
// [VERIFY] against the first weeks of real traffic.
const ERROR_ALARM_THRESHOLD = 5;
// The p95 duration alarm fires at this share of the query timeout.
const DURATION_ALARM_SHARE_OF_TIMEOUT = 0.8;

export interface QueryApiConstructProps {
  readonly knowledgeBaseId: string;
  // The generation inference-profile ARN (context `modelArn`, D-45). This file
  // names no model (AGENTS.md rule 2). If unset, the env var is omitted and the query Lambda fails
  // FAST at cold start ("missing required env var: MODEL_ARN") instead of failing at Bedrock.
  readonly modelArn?: string;
  // Optional separate model for the answerability judge; unset = modelArn.
  readonly answerabilityModelArn?: string;
  // The source profiles that modelArn and answerabilityModelArn were copied from
  // (D-107). Invoking an application profile also needs bedrock:InvokeModel on its source.
  readonly modelSourceArns?: readonly string[];
  // false -> ANSWERABILITY_CHECK=off (no judge). Unset = the application default
  // (on). Settable so no variable is read that infrastructure cannot set (D-104); ticket 42 decides
  // whether the judge stays.
  readonly answerabilityCheck?: boolean;
  readonly costTable: ITable;
  // Required, no fallback to costTable. RetrievalStack passes the evidence-owned freshness table.
  readonly freshnessTable: ITable;
  readonly freshnessSources?: readonly string[];
  // Hours after which the index is reported stale -> INDEX_WARN_AFTER_HOURS (D-75). Default 48.
  readonly indexWarnAfterHours?: number;
  // /feedback verdict store (eval harvesting, ADR-0002).
  readonly feedbackTable: ITable;
  // Converse-path follow-up conversations (D-180): GetItem the session, PutItem it back.
  readonly conversationTable: ITable;
  readonly exactTable: ITable;
  readonly auditLogGroup: ILogGroup;
  readonly dailyCap: number;
  readonly allowedOrigins?: readonly string[];
  // Contextual-grounding GROUNDING threshold, range (0, 1] - 0 is refused because it would block
  // nothing while the guardrail still reports BLOCK/enabled. Provisional 0.7; calibrate with the eval
  // harness (ADR-0008). Configurable so tuning needs no code change.
  readonly groundingThreshold?: number;
  // Guardrail safeguard tier, raw context `guardrailTier` (ticket 15, D-99): `classic` (default) or
  // `standard`, which routes both guardrails through the EU guardrail profile. Unknown fails synth.
  readonly guardrailTier?: string;
  // Runtime toggles surfaced as first-class IaC, so they're tuned via
  // `cdk deploy --context`, not console edits. Each sets the query Lambda env compose.ts reads:
  readonly numberOfResults?: number; // top-k -> NUMBER_OF_RESULTS
  readonly suppressDeprecated?: boolean; // false -> SUPPRESS_DEPRECATED=false
  readonly generationTemperature?: number; // -> GENERATION_TEMPERATURE (D-57)
  readonly generationMaxTokens?: number; // -> GENERATION_MAX_TOKENS (D-57)
  readonly queryDecomposition?: boolean; // true -> QUERY_DECOMPOSITION=on (default OFF)
  // Ticket 16 (D-100), D-180: the generation path -> GENERATION_PATH, always stated; default
  // 'converse' since D-180, 'retrieve-and-generate' is the rollback. The reranker ARN (eu-central-1) is written
  // only on the converse path, where it turns the Rerank step on.
  readonly generationPath?: GenerationPath;
  readonly rerankerModelArn?: string;
  // D-180: the retriever on the converse path -> RETRIEVAL_MODE (unset = 'hybrid'), with the index
  // ARN and the KB's embedding model from IngestionStack -> VECTOR_INDEX_ARN, EMBEDDING_MODEL_ARN.
  // RETRIEVAL_MODE and the index grant exist only on the converse path. The 2 ARNs are written on every
  // path: the index ARN is a strong cross-stack export, and dropping its import on a rollback to
  // retrieve-and-generate would fail the RagIngestionStack deploy (export still in use).
  readonly retrievalMode?: RetrievalMode;
  readonly vectorIndexArn?: string;
  readonly embeddingModelArn?: string;
  // Ops-alerts topic (D-76), separate from the cost topic. When provided, alarms on API
  // 5xx, Query Lambda errors/throttles/p95-duration publish here.
  readonly opsTopic?: ITopic;
  // API protection mode (ticket 52, D-63). Unset = 'none'; an unknown value fails synth.
  readonly apiProtection?: string;
  // Ticket 22 (D-76): X-Ray on the query Lambda and the API stage, and API Gateway access logs to a
  // bounded-retention group. Set by RetrievalStack.
  // Access logs need the Region's API Gateway CloudWatch role, so this also creates that
  // account-level setting (AWS::ApiGateway::Account).
  readonly tracingAndAccessLogs?: boolean;
  // Ticket 20 (D-51): the GET / query console is a dev tool. False (prod) omits UiFn and the GET method.
  readonly queryConsole: boolean;
}

export type GenerationPath = 'retrieve-and-generate' | 'converse';

// Context `generationPath` (D-100, D-180): unset = 'converse' (the default since D-180);
// 'retrieve-and-generate' is the rollback; anything else unknown fails synth.
export function parseGenerationPath(value: unknown): GenerationPath {
  if (value === undefined || value === null || value === '') return 'converse';
  if (value === 'retrieve-and-generate' || value === 'converse') return value;
  throw new Error(`generationPath must be 'retrieve-and-generate' or 'converse' (got ${JSON.stringify(value)})`);
}

export type RetrievalMode = 'semantic' | 'hybrid';

// Context `retrievalMode` (D-180): unset = undefined, which the Converse path reads as 'hybrid' (the
// default since D-180) and RetrieveAndGenerate ignores, so the rollback needs no second flag.
// Anything else unknown fails synth.
export function parseRetrievalMode(value: unknown): RetrievalMode | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === 'semantic' || value === 'hybrid') return value;
  throw new Error(`retrievalMode must be 'semantic' or 'hybrid' (got ${JSON.stringify(value)})`);
}

export class QueryApiConstruct extends Construct {
  // Read by ObservabilityConstruct (dashboard and metric filters).
  readonly api: RestApi;
  readonly queryFn: NodejsFunction;
  // Both guardrails with their published versions: the dashboard's text-unit widget (D-153).
  readonly guardrails: ReadonlyArray<{ readonly arn: string; readonly version: string }>;

  constructor(scope: Construct, id: string, props: QueryApiConstructProps) {
    super(scope, id);
    const stack = Stack.of(this);
    // Fail at synth, not at runtime. (Untyped callers and JS bypass the required props, so check the value too.)
    if (!props.freshnessTable) throw new Error('QueryApiConstruct: freshnessTable is required');
    const freshnessTable = props.freshnessTable;
    const freshnessSources = props.freshnessSources ?? [];
    // Unset = 'converse', the same default the environment below writes (D-180).
    const converse = (props.generationPath ?? 'converse') === 'converse';
    // D-180: hybrid runs only inside ConverseGeneration and needs the index and the KB's embedding model.
    if (props.retrievalMode === 'hybrid' && !converse) {
      throw new Error("retrievalMode 'hybrid' needs generationPath 'converse' (RetrieveAndGenerate has no hybrid retriever)");
    }
    // The retriever that actually runs: unset on the Converse path means hybrid (the D-180 default).
    const hybrid = converse && (props.retrievalMode ?? 'hybrid') === 'hybrid';
    if (hybrid && (!props.vectorIndexArn || !props.embeddingModelArn)) {
      throw new Error("retrievalMode 'hybrid' needs vectorIndexArn and embeddingModelArn from IngestionStack");
    }

    // Guardrail: contextual grounding, BLOCK-only (AGENTS.md rule 5, ADR-0008). The GROUNDING threshold
    // is a moderate-high placeholder - calibrated later with the eval harness (ADR-0002).
    // Bound ONCE and reused by both the draft and the version description below: the number the
    // guardrail enforces and the number the version names must not be able to drift apart.
    const groundingThreshold = props.groundingThreshold ?? DEFAULT_GROUNDING_THRESHOLD;
    // Ticket 15 (D-99): the Standard tier needs a cross-Region guardrail profile; the EU one, whose
    // destinations the deploy residency check verifies (infra/model-residency.ts, D-56).
    // LIMIT: CloudFormation's ContextualGroundingPolicyConfig has no TierConfig (the Bedrock API
    // has `tierConfig`), so on `standard` the grounding guardrail gets the EU profile, but its
    // grounding filter stays on the Classic tier until CloudFormation adds the property (confirmed
    // 2026-11-18, docs/research/bedrock-guardrail-rerank-s3vectors-2026-11-18.md section 1.1).
    const guardrailTier = parseGuardrailTier(props.guardrailTier);
    const crossRegionConfig = guardrailTier === 'standard'
      ? { crossRegionConfig: { guardrailProfileArn: guardrailProfileArn(ENV.region, stack.account) } }
      : {};
    const guardrail = new CfnGuardrail(this, 'Guardrail', {
      ...crossRegionConfig,
      // The `-s3-vectors` suffixes on the guardrail and API names date from the 2-engine split (removed,
      // D-127). They stay: a rename changes deployed names and the API's CloudWatch metrics.
      name: 'rag-grounding-guardrail-s3-vectors',
      blockedInputMessaging: 'This request cannot be processed.',
      blockedOutputsMessaging: "I couldn't find a grounded answer in the docs.",
      contextualGroundingPolicyConfig: {
        // action BLOCK + enabled are explicit: without action the filter can
        // default to NONE (detect-but-don't-block), letting ungrounded answers ship. BLOCK-only is
        // the ADR-0008 stance. (The runtime adapter ALSO fails closed on a detected GROUNDING
        // filter, so grounding is enforced even if this config ever drifts - defense in depth.)
        filtersConfig: [{ type: 'GROUNDING', threshold: groundingThreshold, action: 'BLOCK', enabled: true }],
      },
    });
    // The immutable snapshot the query Lambda actually calls (GUARDRAIL_VERSION below). One
    // version per threshold, never DRAFT (D-87 records the decision).
    //
    // WHY THE DESCRIPTION CARRIES THE THRESHOLD. `AWS::Bedrock::GuardrailVersion` has exactly two
    // properties - `GuardrailIdentifier` and `Description` - and EVERY property on
    // `AWS::Bedrock::Guardrail` is *Update requires: No interruption*. So with the identifier alone,
    // changing `groundingThreshold` updated the guardrail's working DRAFT in place while this
    // resource stayed byte-identical: CloudFormation performed no action on it, cut no new version,
    // and the Lambda kept calling the OLD snapshot. ADR-0008's "calibrate later with eval data" knob
    // was a silent no-op. AWS says it outright: "If you are using a guardrail version, you must
    // create a new version after making changes to the guardrail's working draft. Changes to the
    // working draft are not automatically reflected in existing versions."
    // (https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-manage-versions.html)
    //
    // `Description` is *Update requires: Replacement*, so deriving it from the threshold forces a
    // fresh CreateGuardrailVersion against the already-updated draft (the draft update and this
    // replacement land in the same changeset, and the draft has no interruption). CloudFormation
    // creates the replacement BEFORE deleting the old version, so GUARDRAIL_VERSION resolves to a
    // valid version throughout the update - /query never calls a deleted version.
    //
    // The LITERAL value, not a hash: the Bedrock console lists versions by description, and an
    // operator reading it must be able to see which threshold a version snapshots. `Description` is
    // limited to 1-200 characters; this string is ~90 even with a long decimal.
    //
    // REJECTED ALTERNATIVE - `GUARDRAIL_VERSION: 'DRAFT'`. Bedrock accepts DRAFT as a version
    // identifier, and it would make threshold changes take effect immediately with none of this
    // CloudFormation choreography. Not taken: DRAFT is MUTABLE - anyone with console access can
    // change what /query enforces with no CloudFormation event, no diff, and no way to say after the
    // fact which threshold answered a given query. An auditable grounding gate (ADR-0008/ADR-0019,
    // where the audit log is the whole access story) needs an immutable, numbered snapshot. The
    // extra resource replacement is the price of that, and it is worth paying.
    const guardrailVersion = new CfnGuardrailVersion(this, 'GuardrailVersion', {
      guardrailIdentifier: guardrail.attrGuardrailId,
      description: `Contextual grounding threshold ${groundingThreshold}, tier ${guardrailTier} (ADR-0008). New version cut per threshold or tier change.`,
    });

    // Ticket 15 (D-99): a second, NON-grounding guardrail that RetrieveAndGenerate applies in-call to
    // the question (prompt attack, content filters) and the answer (PII masking). It carries no
    // grounding filter: grounding stays the single check in the Answer policy (D-49). Versioned like
    // the grounding guardrail; the description names the tier, so a tier change cuts a new version.
    const ioGuardrail = new CfnGuardrail(this, 'InputOutputGuardrail', {
      ...crossRegionConfig,
      name: 'rag-input-output-guardrail-s3-vectors',
      blockedInputMessaging: 'This request cannot be processed.',
      blockedOutputsMessaging: 'This answer cannot be shown.',
      contentPolicyConfig: {
        contentFiltersTierConfig: { tierName: guardrailTier === 'standard' ? 'STANDARD' : 'CLASSIC' },
        filtersConfig: [
          // A prompt-attack filter applies to input only; AWS requires its output strength NONE.
          { type: 'PROMPT_ATTACK', inputStrength: PROMPT_ATTACK_STRENGTH, outputStrength: 'NONE', inputAction: 'BLOCK', inputEnabled: true },
          ...Object.entries(INPUT_CONTENT_FILTERS).map(([type, inputStrength]) => ({
            type, inputStrength, inputAction: 'BLOCK', inputEnabled: true, outputStrength: 'NONE', outputEnabled: false,
          })),
        ],
      },
      sensitiveInformationPolicyConfig: {
        piiEntitiesConfig: OUTPUT_PII_ENTITIES.map((type) => ({
          type, action: 'ANONYMIZE', inputEnabled: false, outputEnabled: true, outputAction: 'ANONYMIZE',
        })),
      },
    });
    const ioGuardrailVersion = new CfnGuardrailVersion(this, 'InputOutputGuardrailVersion', {
      guardrailIdentifier: ioGuardrail.attrGuardrailId,
      description: ioGuardrailVersionDescription(guardrailTier, [
        ...OUTPUT_PII_ENTITIES,
        `PROMPT_ATTACK=${PROMPT_ATTACK_STRENGTH}`,
        ...Object.entries(INPUT_CONTENT_FILTERS).map(([type, strength]) => `${type}=${strength}`),
      ]),
    });
    // On `standard`, guardrail calls may run in each documented destination region of the EU
    // profile, and the role needs ApplyGuardrail on the profile ARN in every one of them.
    const guardrailProfileResources = guardrailTier === 'standard'
      ? guardrailProfileDestinations(ENV.region).map((region) => guardrailProfileArn(region, stack.account))
      : [];

    // The query Lambda IS the composed app (entry.ts → createProductionApp). Bundle the @aws-sdk
    // clients (do NOT externalize) so the pinned SDK version ships, rather than relying on the
    // runtime's bundled version.
    // Must stay BELOW API Gateway's integration timeout. It was 30s with no explicit integration
    // timeout set, so the account default applies and the Lambda was not provably the first to
    // give up. When the integration times out first, the caller gets an API Gateway 504 it cannot
    // correlate, while this Lambda runs on to completion and writes an audit record saying the
    // query was ANSWERED - after the cost counter was already incremented. That breaks ADR-0019's
    // "every /query is audited" on the failure path users hit most, and bills for it twice over.
    // At 25s the application times out first and returns its own typed error with a traceId and
    // an audit record (D-33). [VERIFY] the account's actual REST integration timeout at first deploy:
    // https://docs.aws.amazon.com/apigateway/latest/developerguide/limits.html
    const queryTimeout = Duration.seconds(25);
    const observed = props.tracingAndAccessLogs === true;
    // API PROTECTION SWITCH (ticket 52, D-63; modes in infra/api-protection.ts). Resolved before the
    // Lambda because `secret-header` (ADR-0020, D-95) adds a secret the Lambda reads at cold start.
    const protectionMode = parseApiProtection(props.apiProtection);
    const protection = apiProtection(protectionMode, this);
    const proxySecret = protection.proxySecret;
    const queryFn = new NodejsFunction(this, 'QueryFn', {
      runtime: Runtime.NODEJS_24_X,
      ...(observed ? { tracing: Tracing.ACTIVE } : {}),
      entry: ENTRY,
      handler: 'handler',
      timeout: queryTimeout,
      // Explicit rather than the 128 MB default. This function bundles the entire AWS SDK
      // (externalModules: []), and at 128 MB it gets a fraction of a vCPU to parse and initialise
      // it - which is cold-start latency, and latency here turns into integration timeouts.
      // Steady state is I/O-bound on Bedrock, so this is sized for startup, not throughput.
      // [VERIFY] with real measurements at the destination before tuning further.
      memorySize: QUERY_MEMORY_MB,
      reservedConcurrentExecutions: QUERY_RESERVED_CONCURRENCY,
      bundling: {
        externalModules: [],
        // D-129: the generation prompt always ships as a file in the package (like D-121's allowlists).
        commandHooks: {
          beforeBundling: () => [],
          beforeInstall: () => [],
          afterBundling: (_inputDir: string, outputDir: string) => [`cp "${GENERATION_PROMPT_FILE}" "${outputDir}/${GENERATION_PROMPT_NAME}"`],
        },
      },
      logGroup: opsLogGroup(this, 'QueryFnLogs'), // bounded retention
      // secret-header only: the AWS Parameters and Secrets Lambda Extension serves the secret on
      // localhost, so the bundle needs no Secrets Manager SDK client (src/adapters/secrets).
      ...(proxySecret ? { paramsAndSecrets: ParamsAndSecretsLayerVersion.fromVersion(ParamsAndSecretsVersions.V1_0_103) } : {}),
      environment: queryLambdaEnvironment({
        ...(proxySecret ? { API_PROTECTION: protectionMode, API_PROTECTION_SECRET_ARN: proxySecret.secretArn } : {}),
        KNOWLEDGE_BASE_ID: props.knowledgeBaseId,
        EXACT_TABLE_NAME: props.exactTable.tableName,
        COST_TABLE_NAME: props.costTable.tableName,
        FRESHNESS_TABLE_NAME: freshnessTable.tableName,
        FRESHNESS_REQUIRED_SOURCES: freshnessSources.join(','),
        INDEX_WARN_AFTER_HOURS: String(props.indexWarnAfterHours ?? DEFAULT_INDEX_WARN_AFTER_HOURS),
        FEEDBACK_TABLE_NAME: props.feedbackTable.tableName,
        CONVERSATION_TABLE_NAME: props.conversationTable.tableName,
        DAILY_CAP: String(props.dailyCap),
        ...(props.allowedOrigins?.length ? { TRUSTED_ORIGINS: props.allowedOrigins.join(',') } : {}),
        GUARDRAIL_ID: guardrail.attrGuardrailId,
        GUARDRAIL_VERSION: guardrailVersion.attrVersion,
        IO_GUARDRAIL_ID: ioGuardrail.attrGuardrailId,
        IO_GUARDRAIL_VERSION: ioGuardrailVersion.attrVersion,
        AUDIT_LOG_GROUP: props.auditLogGroup.logGroupName,
        AUDIT_LOG_STREAM: 'query',
        ...(props.modelArn ? { MODEL_ARN: props.modelArn } : {}),
        ...(props.answerabilityModelArn ? { ANSWERABILITY_MODEL_ARN: props.answerabilityModelArn } : {}),
        ...(props.answerabilityCheck !== undefined ? { ANSWERABILITY_CHECK: props.answerabilityCheck ? 'on' : 'off' } : {}),
        ...(props.numberOfResults !== undefined ? { NUMBER_OF_RESULTS: String(props.numberOfResults) } : {}),
        ...(props.suppressDeprecated !== undefined ? { SUPPRESS_DEPRECATED: String(props.suppressDeprecated) } : {}),
        ...(props.generationTemperature !== undefined ? { GENERATION_TEMPERATURE: String(props.generationTemperature) } : {}),
        ...(props.generationMaxTokens !== undefined ? { GENERATION_MAX_TOKENS: String(props.generationMaxTokens) } : {}),
        ...(props.queryDecomposition !== undefined ? { QUERY_DECOMPOSITION: props.queryDecomposition ? 'on' : 'off' } : {}),
        GENERATION_PATH: props.generationPath ?? 'converse',
        ...(converse && props.rerankerModelArn ? { RERANKER_MODEL_ARN: props.rerankerModelArn } : {}),
        ...(converse ? { RETRIEVAL_MODE: props.retrievalMode ?? 'hybrid' } : {}),
        ...(props.vectorIndexArn ? { VECTOR_INDEX_ARN: props.vectorIndexArn } : {}),
        ...(props.embeddingModelArn ? { EMBEDDING_MODEL_ARN: props.embeddingModelArn } : {}),
      }),
    });

    // Least-privilege data access.
    // The code only calls BatchGetCommand on these 2 tables (exact lookup, freshness gate), so grant
    // BatchGetItem alone: no Scan, no Query (D-164).
    queryFn.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ['dynamodb:BatchGetItem'],
        resources: [props.exactTable.tableArn, freshnessTable.tableArn],
      }),
    );
    // GetItem (kill switch, strongly consistent) + UpdateItem (day counter); no transaction (D-138).
    queryFn.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem'],
        resources: [props.costTable.tableArn],
      }),
    );
    props.auditLogGroup.grantWrite(queryFn); // CreateLogStream + PutLogEvents on the audit group
    props.feedbackTable.grantWriteData(queryFn); // PutItem for /feedback verdicts
    // D-180: only the 2 calls DynamoConversationStore makes (a strongly consistent GetItem, a PutItem).
    queryFn.addToRolePolicy(new PolicyStatement({
      effect: Effect.ALLOW,
      actions: ['dynamodb:GetItem', 'dynamodb:PutItem'],
      resources: [props.conversationTable.tableArn],
    }));
    proxySecret?.grantRead(queryFn); // GetSecretValue on the proxy secret only (secret-header mode)

    // Bedrock grants (ADR-0017): Retrieve + RetrieveAndGenerate against the classic KB, plus
    // model invocation for the generation step. The eu. inference profile ROUTES ACROSS EU
    // regions, so the underlying foundation-model grant names the 6 EU Regions (EU_INFERENCE_REGIONS, D-164). LIVE-VERIFIED at the
    // first dev deploy (2026-07-28): RetrieveAndGenerate with an inference-profile ARN also needs
    // `bedrock:GetInferenceProfile` on the profile to RESOLVE it (without it: "Not authorized to
    // call GetInferenceProfile"). Actions split by resource: model/profile actions target models
    // + profiles; GetInferenceProfile targets only the profile.
    queryFn.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: [
          'bedrock:Retrieve',
          'bedrock:RetrieveAndGenerate',
          'bedrock:ApplyGuardrail',
          'bedrock:InvokeModel',
          'bedrock:InvokeModelWithResponseStream',
          'bedrock:GetInferenceProfile',
        ],
        resources: [
          stack.formatArn({ service: 'bedrock', resource: 'knowledge-base', resourceName: props.knowledgeBaseId }),
          guardrail.attrGuardrailArn,
          ioGuardrail.attrGuardrailArn,
          ...guardrailProfileResources,
          ...EU_INFERENCE_REGIONS.map((region) => `arn:aws:bedrock:${region}::foundation-model/*`),
          ...(props.modelArn ? [props.modelArn] : [`arn:aws:bedrock:${stack.region}:${stack.account}:inference-profile/*`]),
          ...(props.answerabilityModelArn ? [props.answerabilityModelArn] : []),
          ...(props.modelSourceArns ?? []),
        ],
      }),
    );
    // Converse path only (D-100): Retrieve and InvokeModel (Converse, and the reranker model in
    // eu-central-1 through the EU-Region foundation-model grant above, which Rerank needs
    // too, D-106) are already granted; Rerank is the one new action. bedrock:Rerank has no resource
    // type, so '*' is its only possible scope, and AWS's own policy uses it (confirmed 2026-11-18,
    // docs/research/bedrock-guardrail-rerank-s3vectors-2026-11-18.md section 2).
    // Only when a reranker is configured (D-180: Converse is the default path, and an unused grant is
    // not least privilege).
    if (converse && props.rerankerModelArn) {
      queryFn.addToRolePolicy(new PolicyStatement({ effect: Effect.ALLOW, actions: ['bedrock:Rerank'], resources: ['*'] }));
    }
    // D-180 (C11): the hybrid retriever's QueryVectors (with a filter and returnMetadata, which also
    // need GetVectors) on the one index, never a wildcard, and only when hybrid runs (the default on
    // the Converse path). The query embedding is InvokeModel on the KB's model in eu-west-1, already
    // covered by the EU foundation-model grant above.
    if (hybrid && props.vectorIndexArn) {
      queryFn.addToRolePolicy(
        new PolicyStatement({ effect: Effect.ALLOW, actions: ['s3vectors:QueryVectors', 's3vectors:GetVectors'], resources: [props.vectorIndexArn] }),
      );
    }

    // REST API, with no authorizer (ADR-0019). Cost and abuse are bounded by the stage throttle
    // below, the Lambda reserved concurrency and the daily cost cap. In mode `none` confidentiality is
    // not bounded at all - anyone with the URL can read the approved corpus through answers and
    // citations. In mode `secret-header` the query Lambda refuses a request without the proxy's
    // header before any paid work (ADR-0020, D-95).
    //
    // The mode's RestApi props (policy, endpoint type) are spread in below. Neither mode sets any,
    // so no `policy` is set and API Gateway itself admits every request.
    const api = new RestApi(this, 'QueryApi', {
      ...protection.restApi,
      // CloudWatch keys API metrics on ApiName. The suffix dates from the 2-engine split (D-109,
      // D-127) and stays: renaming the API changes its metrics and dashboard.
      restApiName: 'rag-query-api-s3-vectors',
      // REGIONAL ends the caller's TLS in eu-west-1 and keeps the TLS handshake inside the EU on the
      // default endpoint (D-169, ticket 64). The security policy is set below on the L1 resource.
      endpointTypes: [EndpointType.REGIONAL],
      // Stage throttle: a rate and burst sized to the Lambda slots cap abusive/runaway traffic before
      // it reaches the (paid) Bedrock calls - defence in depth with the reserved concurrency + cost cap.
      deployOptions: {
        stageName: 'prod',
        throttlingRateLimit: STAGE_THROTTLE_RATE,
        throttlingBurstLimit: STAGE_THROTTLE_BURST,
        ...(observed
          ? {
              tracingEnabled: true,
              accessLogDestination: new LogGroupLogDestination(opsLogGroup(this, 'ApiAccessLogs')),
              accessLogFormat: AccessLogFormat.jsonWithStandardFields(),
            }
          : {}),
      },
      ...(observed ? { cloudWatchRole: true } : {}),
    });
    // `RestApiProps` has no security policy prop in this aws-cdk-lib, so the L1 escape hatch sets it.
    // AWS refuses an update from TLS_1_0 to the legacy TLS_1_2, so the enhanced policy with the same
    // TLS 1.2 and 1.3 ciphers is used; an enhanced policy requires an endpoint access mode (D-169).
    // An API that is still EDGE (dev, created before D-169) needs 2 deploys: API Gateway refuses the
    // endpoint type and the enhanced policy in 1 update. Context `queryApiMigration=regional-first`
    // (deploy 1) changes only the endpoint type and keeps the legacy policy; deploy 2 (no flag) adds
    // the policy. A new API is created with the end state in 1 deploy.
    const cfnApi = api.node.defaultChild as CfnRestApi;
    if (parseQueryApiMigration(this.node.tryGetContext('queryApiMigration')) !== 'regional-first') {
      cfnApi.securityPolicy = 'SecurityPolicy_TLS13_1_2_2021_06';
      cfnApi.endpointAccessMode = 'BASIC';
    }
    // The deployment hash covers methods and resources, not these API properties. Salt it so the
    // stage gets a new deployment when they change (the endpoint-type migration asks for a redeploy).
    api.latestDeployment?.addToLogicalId({ endpointTypes: ['REGIONAL'], securityPolicy: cfnApi.securityPolicy, endpointAccessMode: cfnApi.endpointAccessMode });
    this.api = api;
    this.queryFn = queryFn;
    this.guardrails = [
      { arn: guardrail.attrGuardrailArn, version: guardrailVersion.attrVersion },
      { arn: ioGuardrail.attrGuardrailArn, version: ioGuardrailVersion.attrVersion },
    ];
    // A stage-throttle 429 gets a contract body (D-141). API Gateway's default body has no `kind`, so
    // the chat client showed "Request failed with status 429" as an unknown error. The kind reads as
    // "busy, try again", not as a fault (D-143). No CORS headers: the intended caller is the Backstage
    // backend, server to server.
    api.addGatewayResponse('Throttled', {
      type: ResponseType.THROTTLED,
      statusCode: '429',
      responseHeaders: { 'Retry-After': "'5'" },
      templates: {
        'application/json': JSON.stringify({
          error: 'Ask the docs is busy. Try again in a few seconds.',
          kind: 'request/rate-limited' satisfies (typeof GATEWAY_ERROR_KINDS)[number],
        }),
      },
    });
    // CORS is a read control only; the Lambda repeats this exact policy before it parses or routes
    // a browser request. No configured origin means no preflight route and no direct browser use.
    const cors = props.allowedOrigins?.length ? {
      allowOrigins: [...props.allowedOrigins],
      allowMethods: ['POST', 'OPTIONS'],
      // x-rag-session-id: the conversation header (ticket 70, D-120).
      allowHeaders: [...Cors.DEFAULT_HEADERS, IDEMPOTENCY_HEADER, SESSION_HEADER],
    } : undefined;
    const queryResource = cors
      ? api.root.addResource('query', { defaultCorsPreflightOptions: cors })
      : api.root.addResource('query');
    queryResource.addMethod('POST', new LambdaIntegration(queryFn), {
      authorizationType: AuthorizationType.NONE, // public by owner decision (ADR-0019)
    });
    // POST /feedback: same Lambda (entry.ts dispatches by resource path), same public API. Records
    // an up/down verdict on an answer (by traceId) for eval harvesting (ADR-0002). Never touches the
    // answer path - a feedback failure can't affect a query.
    const feedbackResource = cors
      ? api.root.addResource('feedback', { defaultCorsPreflightOptions: cors })
      : api.root.addResource('feedback');
    feedbackResource.addMethod('POST', new LambdaIntegration(queryFn), {
      authorizationType: AuthorizationType.NONE,
    });

    // The query console (GET /), dev only (ticket 20, D-51): a static, self-contained page served by a
    // stdlib-only Lambda from the SAME API, so it shares one URL and one protection switch with /query
    // (ADR-0019). No AWS SDK, no data access. The production template has neither UiFn nor GET /.
    if (props.queryConsole) {
      const uiFn = new LambdaFunction(this, 'UiFn', {
        runtime: Runtime.NODEJS_24_X,
        code: Code.fromAsset(UI_DIR),
        handler: 'handler.handler',
        timeout: Duration.seconds(10),
        memorySize: 128,
        logGroup: opsLogGroup(this, 'UiFnLogs'), // bounded retention
      });
      api.root.addMethod('GET', new LambdaIntegration(uiFn), {
        authorizationType: AuthorizationType.NONE, // public by owner decision (ADR-0019)
      });
    }

    // Ops alarms (D-76) → ops-alerts topic, separate from the cost topic. Only created
    // when a topic is supplied (RetrievalStack).
    if (props.opsTopic) {
      const topic = props.opsTopic;
      // API 5xx: our own failures reaching the caller (Bedrock/adapter/Lambda faults surface here).
      opsAlarm(this, 'Api5xxAlarm', {
        topic,
        metric: api.metricServerError({ period: Duration.minutes(5), statistic: 'Sum' }),
        threshold: ERROR_ALARM_THRESHOLD,
        alarmDescription: '/query API returning 5xx errors',
      });
      // Query Lambda errors - the composed app throwing/failing.
      opsAlarm(this, 'QueryFnErrorsAlarm', {
        topic,
        metric: queryFn.metricErrors({ period: Duration.minutes(5) }),
        threshold: ERROR_ALARM_THRESHOLD,
        alarmDescription: 'Query Lambda erroring',
      });
      // Lambda concurrency throttles: the reserved-concurrency cap is shedding load. NOTE this does
      // NOT cover API Gateway STAGE throttling - those 429s surface in the API's 4XXError, not in
      // Lambda Throttles, and REST APIs expose no clean per-stage throttle metric in the L2. The
      // stage throttle is defence-in-depth; this alarm is the concurrency signal specifically.
      opsAlarm(this, 'QueryFnThrottlesAlarm', {
        topic,
        metric: queryFn.metricThrottles({ period: Duration.minutes(5) }),
        threshold: 1,
        alarmDescription: 'Query Lambda hitting its reserved-concurrency cap (Lambda throttles)',
      });
      // Duration p95 approaching the timeout → answers about to start failing as 504s.
      opsAlarm(this, 'QueryFnDurationAlarm', {
        topic,
        metric: queryFn.metricDuration({ period: Duration.minutes(5), statistic: 'p95' }),
        threshold: queryTimeout.toMilliseconds() * DURATION_ALARM_SHARE_OF_TIMEOUT, // derived, not pinned
        alarmDescription: 'Query Lambda p95 duration approaching the timeout',
      });
    }
  }
}
