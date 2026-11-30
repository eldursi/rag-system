// The wiring file of the query Lambda (AGENTS.md rule 3 names 2 roots; the other is
// implementations/notify/feedback-notify-entry.ts). `createProductionApp` wires production from env;
// `createFakeRouter` wires fakes, so the whole query path runs with zero AWS.
import { Router } from './modules/router/router.js';
import { AnswerPolicy } from './modules/answering/answer-policy.js';
import { FakeAnswerGeneration } from './implementations/fake/fake-answer-generation.js';
import { FakeExactLookup } from './implementations/fake/fake-exact-lookup.js';
import { FakeCostGuard } from './implementations/fake/fake-cost-guard.js';
import { FakeGrounding } from './implementations/fake/fake-grounding.js';
import { FakeFreshnessCheck, type FakeFreshnessState } from './implementations/fake/fake-freshness-check.js';
import type { Step } from './core/entities/entities.js';
import type { AuditLog } from './modules/interfaces/audit-log.js';
import { GuardrailsGrounding } from './implementations/bedrock/guardrails-grounding.js';
import { BedrockNonAnswerCheck } from './implementations/bedrock/bedrock-non-answer-check.js';
import { ConverseGeneration } from './implementations/bedrock/converse-generation.js';
import { makeBedrockAgentRuntimeClient, makeBedrockRerankClient, makeBedrockRuntimeClient } from './implementations/bedrock/client.js';
import { hybridRetriever } from './implementations/s3vectors/hybrid-retrieval.js';
import { makeS3VectorsClient } from './implementations/s3vectors/client.js';
import { DynamoExactLookup } from './implementations/dynamo/dynamo-exact-lookup.js';
import { DynamoCostGuard } from './implementations/dynamo/dynamo-cost-guard.js';
import { DynamoFreshnessCheck } from './implementations/dynamo/dynamo-freshness-check.js';
import { makeDynamoDocumentClient, makeDynamoReadClient } from './implementations/dynamo/client.js';
import { DynamoFeedback } from './implementations/dynamo/dynamo-feedback.js';
import { DynamoConversationStore } from './implementations/dynamo/dynamo-conversation-store.js';
import type { Feedback } from './modules/interfaces/feedback.js';
import { CloudWatchAuditLog } from './implementations/cloudwatch/cloudwatch-audit-log.js';
import { makeCloudWatchLogsClient } from './implementations/cloudwatch/client.js';
import { deadlineAwareClient } from './implementations/request-deadline.js';
import { extensionSecret } from './implementations/secrets/extension-secret.js';
import envContract from '../contracts/query-lambda-env.contract.json' with { type: 'json' };

export interface FakeAppOptions {
  readonly grounded?: boolean; // false -> exercise the graceful-refusal path
  readonly groundingSteps?: readonly Step[]; // carried into refusal audit events
  readonly dailyCap?: number; // 0 -> exercise the org-wide cost-cap block
  readonly freshnessState?: FakeFreshnessState;
}

export function createFakeRouter(opts: FakeAppOptions = {}): Router {
  return new Router({
    generation: new FakeAnswerGeneration(),
    exactLookup: new FakeExactLookup(),
    costGuard: new FakeCostGuard(opts.dailyCap),
    freshnessCheck: new FakeFreshnessCheck(opts.freshnessState),
    answerPolicy: new AnswerPolicy(new FakeGrounding(opts.grounded ?? true, opts.groundingSteps)),
  });
}

// The production app. Building the SDK clients makes no network call; calls happen only when a
// request arrives.
export interface ProductionApp {
  readonly router: Router;
  readonly auditLog: AuditLog;
  readonly feedback: Feedback; // the /feedback store
  // secret-header mode only: the expected x-rag-shared-secret value, read once per cold start.
  // Undefined in mode `none`, where the edge checks no header.
  readonly sharedSecret?: () => Promise<string>;
}

// The one reader of the query Lambda environment, built from
// `contracts/query-lambda-env.contract.json`, the list infrastructure writes from:
// - a missing `required` or `required-at-cold-start` variable fails here, at cold start, and names it;
// - a variable the contract does not list is ignored (the Lambda runtime sets many);
// - reading a name the contract does not list is a programming error and throws.
// An absent or empty optional variable reads as the contract's default.
export interface QueryLambdaConfig {
  optional(name: string): string | undefined;
  required(name: string): string;
  requiredPositiveInt(name: string): number;
  optionalPositiveInt(name: string): number | undefined;
  optionalTemperature(name: string): number | undefined;
}

export function readConfig(env: NodeJS.ProcessEnv): QueryLambdaConfig {
  const contract = new Map(envContract.variables.map((v) => [v.name, v]));
  for (const variable of envContract.variables) {
    const neededAtStart = variable.presence === 'required' || variable.presence === 'required-at-cold-start';
    if (neededAtStart && !env[variable.name]) throw new Error(`missing required env var: ${variable.name}`);
  }
  const optional = (name: string): string | undefined => {
    const variable = contract.get(name);
    if (!variable) throw new Error(`env var ${name} is not in contracts/query-lambda-env.contract.json`);
    const v = env[name];
    return v === undefined || v === '' ? (variable.default ?? undefined) : v;
  };
  const required = (name: string): string => {
    const v = optional(name);
    if (!v) throw new Error(`missing required env var: ${name}`);
    return v;
  };
  // A bad number fails at cold start rather than as a runtime 502 (NaN, Infinity and whitespace
  // would otherwise pass Number()).
  const requiredPositiveInt = (name: string): number => {
    const v = required(name).trim();
    const n = Number(v);
    if (!Number.isInteger(n) || n <= 0) {
      throw new Error(`env var ${name} must be a positive integer (got ${JSON.stringify(v)})`);
    }
    return n;
  };
  return {
    optional,
    required,
    requiredPositiveInt,
    optionalPositiveInt: (name) => (optional(name) === undefined ? undefined : requiredPositiveInt(name)),
    // Temperature may be 0, so this is not a positive-int read.
    optionalTemperature: (name) => {
      const v = optional(name)?.trim();
      if (v === undefined || v === '') return undefined;
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 1) {
        throw new Error(`env var ${name} must be a number from 0 to 1 (got ${JSON.stringify(v)})`);
      }
      return n;
    },
  };
}

export function createProductionApp(env: NodeJS.ProcessEnv = process.env): ProductionApp {
  const config = readConfig(env);
  const { required, requiredPositiveInt, optionalPositiveInt, optionalTemperature } = config;

  const knowledgeBaseId = required('KNOWLEDGE_BASE_ID');
  // The ARN of the tagged application inference profile that the stack creates (D-107).
  const modelArn = required('MODEL_ARN');
  // The sources whose index age each response reports. None (the dev default, D-206) leaves the age
  // unknown: every response says `updatedAt: null` and `stale: true`.
  const requiredFreshnessSources = (config.optional('FRESHNESS_REQUIRED_SOURCES') ?? '')
    .split(',')
    .map((source) => source.trim())
    .filter(Boolean);

  const agentRuntime = deadlineAwareClient(makeBedrockAgentRuntimeClient());
  const docClient = deadlineAwareClient(makeDynamoDocumentClient());
  // Reads that spend no model tokens get their own client with 3 SDK attempts: the Spend stop
  // GetItem and the freshness BatchGetItem.
  const dynamoReadClient = deadlineAwareClient(makeDynamoReadClient());
  // The grounding guardrail serves only the post-answer Grounding (ApplyGuardrail): one
  // grounding check per answer, in AnswerPolicy. The generation implementation attaches only the separate
  // input-output guardrail (IO_GUARDRAIL_*) in-call.
  const guardrailId = required('GUARDRAIL_ID');
  const guardrailVersion = required('GUARDRAIL_VERSION');

  // The 1 answer path (D-180, D-203): retrieve, optional Rerank (RERANKER_MODEL_ARN set), Converse.
  // The retriever: `hybrid` (the default) = S3 Vectors QueryVectors, with the query embedded by the
  // KB's own model; `semantic` = the KB Retrieve.
  const retrievalMode = config.optional('RETRIEVAL_MODE') ?? 'hybrid';
  if (retrievalMode !== 'semantic' && retrievalMode !== 'hybrid') {
    throw new Error(`RETRIEVAL_MODE must be 'semantic' or 'hybrid' (got ${JSON.stringify(retrievalMode)})`);
  }
  const rerankerModelArn = config.optional('RERANKER_MODEL_ARN');
  const numberOfResults = optionalPositiveInt('NUMBER_OF_RESULTS');
  const suppressDeprecated = config.optional('SUPPRESS_DEPRECATED') !== 'false';
  // 1 Bedrock runtime client: Converse, the hybrid embedding, grounding and the non-answer check.
  // `deadlineAwareClient` keeps no state (it reads the current request's signal per call), so 1 wrapper serves all.
  const bedrockRuntime = deadlineAwareClient(makeBedrockRuntimeClient());
  const generation = new ConverseGeneration(
    agentRuntime,
    bedrockRuntime,
    {
      knowledgeBaseId,
      modelArn,
      numberOfResults,
      suppressDeprecated,
      generationTemperature: optionalTemperature('GENERATION_TEMPERATURE'),
      generationMaxTokens: optionalPositiveInt('GENERATION_MAX_TOKENS'),
      ...(retrievalMode === 'hybrid'
        ? {
            retriever: hybridRetriever(bedrockRuntime, deadlineAwareClient(makeS3VectorsClient()), {
              indexArn: required('VECTOR_INDEX_ARN'),
              embeddingModelArn: required('EMBEDDING_MODEL_ARN'),
              numberOfResults,
              suppressDeprecated,
            }),
          }
        : {}),
      // Follow-up conversations. The standalone-question rewrite runs on the non-answer check
      // model when one is set (usually cheaper), else on MODEL_ARN.
      conversations: new DynamoConversationStore(docClient, { tableName: required('CONVERSATION_TABLE_NAME') }),
      rewriteModelArn: config.optional('NON_ANSWER_CHECK_MODEL_ARN'),
      inputOutputGuardrail: { guardrailId: required('IO_GUARDRAIL_ID'), guardrailVersion: required('IO_GUARDRAIL_VERSION') },
    },
    rerankerModelArn ? { client: deadlineAwareClient(makeBedrockRerankClient()), modelArn: rerankerModelArn } : undefined,
  );

  const router = new Router({
    generation,
    exactLookup: new DynamoExactLookup(docClient, { tableName: required('EXACT_TABLE_NAME') }),
    costGuard: new DynamoCostGuard(
      docClient,
      { tableName: required('COST_TABLE_NAME'), dailyCap: requiredPositiveInt('DAILY_CAP') },
      dynamoReadClient,
    ),
    freshnessCheck: new DynamoFreshnessCheck(dynamoReadClient, {
      tableName: required('FRESHNESS_TABLE_NAME'),
      requiredSources: requiredFreshnessSources,
      indexWarnAfterHours: requiredPositiveInt('INDEX_WARN_AFTER_HOURS'),
    }),
    answerPolicy: new AnswerPolicy(
      new GuardrailsGrounding(bedrockRuntime, {
        guardrailIdentifier: guardrailId,
        guardrailVersion,
      }),
      // The non-answer check, on unless NON_ANSWER_CHECK='off': it turns a grounded
      // non-answer into a refusal. It lets the request continue unchecked, so a judge outage never refuses a good answer.
      config.optional('NON_ANSWER_CHECK') !== 'off'
        ? new BedrockNonAnswerCheck(bedrockRuntime, { modelArn: config.optional('NON_ANSWER_CHECK_MODEL_ARN') ?? modelArn })
        : undefined,
    ),
  });

  const feedback = new DynamoFeedback(docClient, { tableName: required('FEEDBACK_TABLE_NAME') });

  const auditLog = new CloudWatchAuditLog(deadlineAwareClient(makeCloudWatchLogsClient()), {
    logGroupName: required('AUDIT_LOG_GROUP'),
    logStreamName: required('AUDIT_LOG_STREAM'),
  });

  // API protection mode (ADR-0020). Unset is `none`. An unknown value fails at cold start, not open.
  const apiProtection = required('API_PROTECTION');
  if (apiProtection !== 'none' && apiProtection !== 'secret-header') {
    throw new Error(`API_PROTECTION must be 'none' or 'secret-header' (got ${JSON.stringify(apiProtection)})`);
  }
  const sharedSecret =
    apiProtection === 'secret-header' ? extensionSecret(required('API_PROTECTION_SECRET_ARN'), env) : undefined;

  return { router, auditLog, feedback, ...(sharedSecret ? { sharedSecret } : {}) };
}
