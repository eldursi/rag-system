// The composition root of the query Lambda (AGENTS.md rule 3 names 2 roots; the other is
// adapters/notify/feedback-notify-entry.ts). `createProductionApp` wires production from env;
// `createFakeRouter` wires fakes, so the whole query path runs with zero AWS.
import { Router } from './modules/router/router.js';
import { AnswerPolicy } from './modules/answering/answer-policy.js';
import { FakeAnswerGeneration } from './adapters/fake/fake-answer-generation.js';
import { FakeExactLookup } from './adapters/fake/fake-exact-lookup.js';
import { FakeCostGuard } from './adapters/fake/fake-cost-guard.js';
import { FakeGrounding } from './adapters/fake/fake-grounding.js';
import { FakeFreshnessGate, type FakeFreshnessState } from './adapters/fake/fake-freshness-gate.js';
import type { TraceEvent } from './core/entities/entities.js';
import type { AuditLogPort } from './modules/ports/audit-log-port.js';
import { S3VectorsRetrieval, loadBundledGenerationPrompt } from './adapters/bedrock/s3-vectors-retrieval.js';
import { GuardrailsGrounding } from './adapters/bedrock/guardrails-grounding.js';
import { BedrockAnswerability } from './adapters/bedrock/bedrock-answerability.js';
import { ConverseGeneration } from './adapters/bedrock/converse-generation.js';
import { makeBedrockAgentRuntimeClient, makeBedrockRerankClient, makeBedrockRuntimeClient } from './adapters/bedrock/client.js';
import { hybridRetriever } from './adapters/s3vectors/hybrid-retrieval.js';
import { makeS3VectorsClient } from './adapters/s3vectors/client.js';
import { DynamoExactLookup } from './adapters/dynamo/dynamo-exact-lookup.js';
import { DynamoCostGuard } from './adapters/dynamo/dynamo-cost-guard.js';
import { DynamoFreshnessGate } from './adapters/dynamo/dynamo-freshness-gate.js';
import { makeDynamoDocumentClient, makeDynamoReadClient } from './adapters/dynamo/client.js';
import { DynamoFeedback } from './adapters/dynamo/dynamo-feedback.js';
import { DynamoConversationStore } from './adapters/dynamo/dynamo-conversation-store.js';
import type { FeedbackPort } from './modules/ports/feedback-port.js';
import { CloudWatchAuditLog } from './adapters/cloudwatch/cloudwatch-audit-log.js';
import { makeCloudWatchLogsClient } from './adapters/cloudwatch/client.js';
import { deadlineAwareClient } from './adapters/request-deadline.js';
import { extensionSecret } from './adapters/secrets/extension-secret.js';
import envContract from '../contracts/query-lambda-env.contract.json' with { type: 'json' };

export interface FakeAppOptions {
  readonly grounded?: boolean; // false -> exercise the graceful-refusal path
  readonly groundingTrace?: readonly TraceEvent[]; // carried into refusal audit events
  readonly dailyCap?: number; // 0 -> exercise the org-wide cost-cap block
  readonly freshnessState?: FakeFreshnessState;
}

export function createFakeRouter(opts: FakeAppOptions = {}): Router {
  return new Router({
    generation: new FakeAnswerGeneration(),
    exactLookup: new FakeExactLookup(),
    costGuard: new FakeCostGuard(opts.dailyCap),
    freshnessGate: new FakeFreshnessGate(opts.freshnessState),
    answerPolicy: new AnswerPolicy(new FakeGrounding(opts.grounded ?? true, opts.groundingTrace)),
  });
}

// The production app. Building the SDK clients makes no network call; calls happen only when a
// request arrives.
export interface ProductionApp {
  readonly router: Router;
  readonly auditLog: AuditLogPort;
  readonly feedback: FeedbackPort; // the /feedback store
  // secret-header mode only: the expected x-rag-proxy-secret value, read once per cold start.
  // Undefined in mode `none`, where the edge checks no header.
  readonly proxySecret?: () => Promise<string>;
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
  const requiredFreshnessSources = required('FRESHNESS_REQUIRED_SOURCES')
    .split(',')
    .map((source) => source.trim())
    .filter(Boolean);

  const agentRuntime = deadlineAwareClient(makeBedrockAgentRuntimeClient());
  const docClient = deadlineAwareClient(makeDynamoDocumentClient());
  // Reads that spend no model tokens get their own client with 3 SDK attempts: the kill-switch
  // GetItem and the freshness BatchGetItem.
  const dynamoReadClient = deadlineAwareClient(makeDynamoReadClient());
  // The grounding guardrail serves only the post-answer GroundingPort (ApplyGuardrail): one
  // grounding check per answer, in AnswerPolicy. The generation adapters attach only the separate
  // input-output guardrail (IO_GUARDRAIL_*) in-call.
  const guardrailId = required('GUARDRAIL_ID');
  const guardrailVersion = required('GUARDRAIL_VERSION');

  // The index age is read per configured source. With none, every response would carry
  // `updatedAt: null` on a deployment that looks healthy. A value such as ' , ' passes the
  // required check, so the parsed list is checked too.
  if (requiredFreshnessSources.length === 0) {
    throw new Error(
      'FRESHNESS_REQUIRED_SOURCES must name at least one source: with nothing to check, the index ' +
        'age on every response is unknown',
    );
  }

  // GENERATION_PATH: `converse` (the default) = retrieve (hybrid by default), optional Rerank
  // (RERANKER_MODEL_ARN set), Converse; `retrieve-and-generate` = RetrieveAndGenerate, the rollback.
  const generationPath = required('GENERATION_PATH');
  if (generationPath !== 'retrieve-and-generate' && generationPath !== 'converse') {
    throw new Error(`GENERATION_PATH must be 'retrieve-and-generate' or 'converse' (got ${JSON.stringify(generationPath)})`);
  }
  // The retriever on the Converse path: `hybrid` (the default) = S3 Vectors QueryVectors, with the
  // query embedded by the KB's own model; `semantic` = the KB Retrieve. RetrieveAndGenerate has its
  // own retrieval, so an explicit hybrid there fails here.
  const retrievalMode = config.optional('RETRIEVAL_MODE') ?? (generationPath === 'converse' ? 'hybrid' : 'semantic');
  if (retrievalMode !== 'semantic' && retrievalMode !== 'hybrid') {
    throw new Error(`RETRIEVAL_MODE must be 'semantic' or 'hybrid' (got ${JSON.stringify(retrievalMode)})`);
  }
  if (retrievalMode === 'hybrid' && generationPath !== 'converse') {
    throw new Error("RETRIEVAL_MODE 'hybrid' needs GENERATION_PATH 'converse'");
  }
  const rerankerModelArn = config.optional('RERANKER_MODEL_ARN');
  const numberOfResults = optionalPositiveInt('NUMBER_OF_RESULTS');
  const suppressDeprecated = config.optional('SUPPRESS_DEPRECATED') !== 'false';
  // 1 Bedrock runtime client: Converse, the hybrid embedding, grounding and the answerability judge.
  // `deadlineAwareClient` keeps no state (it reads the current request's signal per call), so 1 wrapper serves all.
  const bedrockRuntime = deadlineAwareClient(makeBedrockRuntimeClient());
  const generation =
    generationPath === 'converse'
      ? new ConverseGeneration(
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
            // Follow-up conversations. The standalone-question rewrite runs on the answerability
            // model when one is set (usually cheaper), else on MODEL_ARN.
            conversations: new DynamoConversationStore(docClient, { tableName: required('CONVERSATION_TABLE_NAME') }),
            rewriteModelArn: config.optional('ANSWERABILITY_MODEL_ARN'),
            inputOutputGuardrail: { guardrailId: required('IO_GUARDRAIL_ID'), guardrailVersion: required('IO_GUARDRAIL_VERSION') },
          },
          rerankerModelArn ? { client: deadlineAwareClient(makeBedrockRerankClient()), modelArn: rerankerModelArn } : undefined,
        )
      : new S3VectorsRetrieval(agentRuntime, {
          knowledgeBaseId,
          modelArn,
          numberOfResults,
          suppressDeprecated,
          queryDecomposition: config.optional('QUERY_DECOMPOSITION') === 'on',
          generationTemperature: optionalTemperature('GENERATION_TEMPERATURE'),
          generationMaxTokens: optionalPositiveInt('GENERATION_MAX_TOKENS'),
          // The bundled infra/prompts/generation-prompt.txt in the Lambda package root. A missing file
          // or a missing placeholder throws at cold start.
          generationPromptTemplate: loadBundledGenerationPrompt(env.LAMBDA_TASK_ROOT ?? process.cwd()),
          inputOutputGuardrail: { guardrailId: required('IO_GUARDRAIL_ID'), guardrailVersion: required('IO_GUARDRAIL_VERSION') },
        });

  const router = new Router({
    generation,
    exactLookup: new DynamoExactLookup(docClient, { tableName: required('EXACT_TABLE_NAME') }),
    costGuard: new DynamoCostGuard(
      docClient,
      { tableName: required('COST_TABLE_NAME'), dailyCap: requiredPositiveInt('DAILY_CAP') },
      dynamoReadClient,
    ),
    freshnessGate: new DynamoFreshnessGate(dynamoReadClient, {
      tableName: required('FRESHNESS_TABLE_NAME'),
      requiredSources: requiredFreshnessSources,
      indexWarnAfterHours: requiredPositiveInt('INDEX_WARN_AFTER_HOURS'),
    }),
    answerPolicy: new AnswerPolicy(
      new GuardrailsGrounding(bedrockRuntime, {
        guardrailIdentifier: guardrailId,
        guardrailVersion,
      }),
      // The answerability judge, on unless ANSWERABILITY_CHECK='off': it turns a grounded
      // non-answer into a refusal. It fails open, so a judge outage never refuses a good answer.
      config.optional('ANSWERABILITY_CHECK') !== 'off'
        ? new BedrockAnswerability(bedrockRuntime, { modelArn: config.optional('ANSWERABILITY_MODEL_ARN') ?? modelArn })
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
  const proxySecret =
    apiProtection === 'secret-header' ? extensionSecret(required('API_PROTECTION_SECRET_ARN'), env) : undefined;

  return { router, auditLog, feedback, ...(proxySecret ? { proxySecret } : {}) };
}
