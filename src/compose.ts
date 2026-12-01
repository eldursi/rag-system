// The wiring file of the query Lambda (AGENTS.md rule 3 names 2 roots; the other is
// implementations/notify/feedback-notify-entry.ts). `createProductionApp` wires production from env;
// `createFakeRouter` wires fakes, so the whole query path runs with zero AWS.
import { Router } from './modules/router/router.js';
import { AnswerPolicy } from './modules/answering/answer-policy.js';
import { Conversation } from './modules/conversation/conversation.js';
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
import { makeBedrockRerankClient, makeBedrockRuntimeClient } from './implementations/bedrock/client.js';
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
import { readQuerySettings } from '../contracts/query-settings.js';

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
  // The browser origins the API entry admits (context allowedOrigins); empty = no browser access.
  readonly trustedOrigins: readonly string[];
}

export function createProductionApp(env: NodeJS.ProcessEnv = process.env): ProductionApp {
  // The one read of the environment (contracts/query-settings.ts): a missing required variable or a
  // bad value fails here, at cold start, with the same message as at synth.
  const settings = readQuerySettings(env);

  // The ARN of the tagged application inference profile that the stack creates (D-107).
  const modelArn = settings.modelArn;

  const docClient = deadlineAwareClient(makeDynamoDocumentClient());
  // Reads that spend no model tokens get their own client with 3 SDK attempts: the Spend stop
  // GetItem and the freshness BatchGetItem.
  const dynamoReadClient = deadlineAwareClient(makeDynamoReadClient());

  // The 1 answer path (D-180, D-203): hybrid retrieve (S3 Vectors QueryVectors, with the query embedded
  // by the KB's own model), optional Rerank (RERANKER_MODEL_ARN set), Converse.
  const rerankerModelArn = settings.rerankerModelArn;
  // 1 Bedrock runtime client: Converse, the hybrid embedding, grounding and the non-answer check.
  // `deadlineAwareClient` keeps no state (it reads the current request's signal per call), so 1 wrapper serves all.
  const bedrockRuntime = deadlineAwareClient(makeBedrockRuntimeClient());
  const generation = new ConverseGeneration(
    bedrockRuntime,
    {
      modelArn,
      generationTemperature: settings.generationTemperature,
      generationMaxTokens: settings.generationMaxTokens,
      retriever: hybridRetriever(bedrockRuntime, deadlineAwareClient(makeS3VectorsClient()), {
        indexArn: settings.vectorIndexArn,
        embeddingModelArn: settings.embeddingModelArn,
        numberOfResults: settings.numberOfResults,
        suppressDeprecated: settings.suppressDeprecated,
      }),
      // The standalone-question rewrite of a follow-up runs on the non-answer check model when one
      // is set (usually cheaper), else on MODEL_ARN.
      rewriteModelArn: settings.nonAnswerCheckModelArn,
      inputOutputGuardrail: { guardrailId: settings.ioGuardrailId, guardrailVersion: settings.ioGuardrailVersion },
    },
    rerankerModelArn ? { client: deadlineAwareClient(makeBedrockRerankClient()), modelArn: rerankerModelArn } : undefined,
  );

  const router = new Router({
    generation,
    // Follow-up conversations, saved after the Answer policy.
    conversation: new Conversation(new DynamoConversationStore(docClient, { tableName: settings.conversationTableName })),
    exactLookup: new DynamoExactLookup(docClient, { tableName: settings.exactTableName }),
    costGuard: new DynamoCostGuard(
      docClient,
      { tableName: settings.costTableName, dailyCap: settings.dailyCap },
      dynamoReadClient,
    ),
    // The sources whose index age each response reports. None (the dev default, D-206) leaves the age
    // unknown: every response says `updatedAt: null` and `stale: true`.
    freshnessCheck: new DynamoFreshnessCheck(dynamoReadClient, {
      tableName: settings.freshnessTableName,
      requiredSources: settings.freshnessRequiredSources,
      indexWarnAfterHours: settings.indexWarnAfterHours,
    }),
    answerPolicy: new AnswerPolicy(
      // The grounding guardrail serves only the post-answer Grounding (ApplyGuardrail): one
      // grounding check per answer, in AnswerPolicy. The generation implementation attaches only the separate
      // input-output guardrail (IO_GUARDRAIL_*) in-call.
      new GuardrailsGrounding(bedrockRuntime, {
        guardrailIdentifier: settings.guardrailId,
        guardrailVersion: settings.guardrailVersion,
      }),
      // The non-answer check, on unless NON_ANSWER_CHECK='off': it turns a grounded
      // non-answer into a refusal. It lets the request continue unchecked, so a judge outage never refuses a good answer.
      settings.nonAnswerCheck
        ? new BedrockNonAnswerCheck(bedrockRuntime, { modelArn: settings.nonAnswerCheckModelArn ?? modelArn })
        : undefined,
    ),
  });

  const feedback = new DynamoFeedback(docClient, { tableName: settings.feedbackTableName });

  const auditLog = new CloudWatchAuditLog(deadlineAwareClient(makeCloudWatchLogsClient()), {
    logGroupName: settings.auditLogGroup,
    logStreamName: settings.auditLogStream,
  });

  // API protection mode (ADR-0020). Unset is `none`; an unknown value failed above, not open.
  let sharedSecret: (() => Promise<string>) | undefined;
  if (settings.apiProtection === 'secret-header') {
    if (!settings.apiProtectionSecretArn) throw new Error('missing required env var: API_PROTECTION_SECRET_ARN');
    sharedSecret = extensionSecret(settings.apiProtectionSecretArn, env);
  }

  return { router, auditLog, feedback, trustedOrigins: settings.allowedOrigins, ...(sharedSecret ? { sharedSecret } : {}) };
}
