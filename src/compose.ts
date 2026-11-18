// Composition root: the only file that names adapters (AGENTS.md rule 3). `createProductionApp`
// wires production from env; `createFakeRouter` wires fakes for tests, so the whole query path
// runs with zero AWS (ADR-0013).
import { Router } from './modules/router/router.js';
import { AnswerPolicy } from './modules/answering/answer-policy.js';
import { FakeAnswerGeneration } from './adapters/fake/fake-answer-generation.js';
import { FakeExactLookup } from './adapters/fake/fake-exact-lookup.js';
import { FakeCostGuard } from './adapters/fake/fake-cost-guard.js';
import { FakeGrounding } from './adapters/fake/fake-grounding.js';
import { FakeFreshnessGate, type FakeFreshnessState } from './adapters/fake/fake-freshness-gate.js';
import type { TraceEvent } from './core/entities/entities.js';
import type { AuditLogPort } from './modules/ports/audit-log-port.js';
import type { FoundationModel } from './modules/agentic/agentic-config.js';
import { BedrockRetrieval } from './adapters/bedrock/bedrock-retrieval.js';
import { S3VectorsRetrieval, resolveGenerationPromptTemplate } from './adapters/bedrock/s3-vectors-retrieval.js';
import { GuardrailsGrounding } from './adapters/bedrock/guardrails-grounding.js';
import { BedrockAnswerability } from './adapters/bedrock/bedrock-answerability.js';
import { ConverseGeneration } from './adapters/bedrock/converse-generation.js';
import { makeBedrockAgentRuntimeClient, makeBedrockRerankClient, makeBedrockRuntimeClient } from './adapters/bedrock/client.js';
import { DynamoExactLookup } from './adapters/dynamo/dynamo-exact-lookup.js';
import { DynamoCostGuard } from './adapters/dynamo/dynamo-cost-guard.js';
import { DynamoFreshnessGate } from './adapters/dynamo/dynamo-freshness-gate.js';
import { makeDynamoDocumentClient } from './adapters/dynamo/client.js';
import { DynamoFeedback } from './adapters/dynamo/dynamo-feedback.js';
import { NoopFeedback } from './adapters/noop/noop-feedback.js';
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

// Builds the AWS-free router graph used by tests and local checks, proving the application layer
// can run without real adapters or AWS calls.
export function createFakeRouter(opts: FakeAppOptions = {}): Router {
  return new Router({
    generation: new FakeAnswerGeneration(),
    exactLookup: new FakeExactLookup(),
    costGuard: new FakeCostGuard(opts.dailyCap),
    freshnessGate: new FakeFreshnessGate(opts.freshnessState),
    answerPolicy: new AnswerPolicy(new FakeGrounding(opts.grounded ?? true, opts.groundingTrace)),
  });
}

// The fully-wired production app: the Router + the AuditLogPort the serving handler needs. This is
// the ONE place production adapters are named (everything else depends on ports). Building the
// SDK clients here has no side effects / no network - calls happen only when a request arrives, so
// this stays AWS-free until used.
export interface ProductionApp {
  readonly router: Router;
  readonly auditLog: AuditLogPort;
  readonly feedback: FeedbackPort; // the /feedback endpoint's store (eval-harvesting, ADR-0002)
  // secret-header mode only (ADR-0020, D-95): the expected x-rag-proxy-secret value, read once per
  // cold start. Undefined in mode `none`, where the edge checks no header.
  readonly proxySecret?: () => Promise<string>;
}

// The answerability judge is a narrow yes/no call, so it may run on a cheaper model than
// generation. ANSWERABILITY_MODEL_ARN overrides; otherwise the judge reuses MODEL_ARN.
// Kept for its tests; the composition root reads both names through readConfig (D-104, review 2026-11-18).
export function answerabilityModelArn(env: NodeJS.ProcessEnv): string {
  const arn = env.ANSWERABILITY_MODEL_ARN || env.MODEL_ARN;
  if (!arn) throw new Error('missing required env var: MODEL_ARN');
  return arn;
}

// The one reader of the query Lambda environment (ticket 26, D-104). Built from
// `contracts/query-lambda-env.contract.json`, the list infrastructure writes from:
// - a missing `required` variable fails here, at cold start, and names the variable;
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
    if (variable.presence === 'required' && !env[variable.name]) throw new Error(`missing required env var: ${variable.name}`);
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
  // Validate numeric config at cold start so a bad value fails fast here rather than becoming a
  // runtime 502 (NaN/Infinity/whitespace would otherwise slip through Number()).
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
    // Temperature may be 0, so this is not a positive-int read (D-57).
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

// Reads config from the environment so the same image runs per-env via CDK-injected variables.
export function createProductionApp(env: NodeJS.ProcessEnv = process.env): ProductionApp {
  const config = readConfig(env);
  const { required, requiredPositiveInt, optionalPositiveInt, optionalTemperature } = config;

  const knowledgeBaseId = required('KNOWLEDGE_BASE_ID');
  // Legacy engine: MANAGED unless a modelArn is pinned - ADR-0004/0006's open measured FM
  // comparison decides CUSTOM, not ADR-0017 (which decided the retrieval engine).
  const modelArn = config.optional('MODEL_ARN');
  const foundationModel: FoundationModel | undefined = modelArn
    ? { type: 'CUSTOM', modelArn }
    : undefined;
  // The legacy engine's agentic loop runs at the adapter's bound (2, AGENTS.md rule 5). There is no
  // MAX_AGENT_ITERATION variable: infrastructure never set it (D-104).
  const requiredFreshnessSources = (config.optional('FRESHNESS_REQUIRED_SOURCES') ?? '')
    .split(',')
    .map((source) => source.trim())
    .filter(Boolean);

  const agentRuntime = deadlineAwareClient(makeBedrockAgentRuntimeClient());
  const docClient = deadlineAwareClient(makeDynamoDocumentClient());
  // The grounding guardrail drives the post-answer GroundingPort (ApplyGuardrail) only: one grounding
  // check per answer, in AnswerPolicy (D-49). The s3-vectors adapter attaches only the separate
  // non-grounding guardrail (IO_GUARDRAIL_*, ticket 15) in-call.
  const guardrailId = required('GUARDRAIL_ID');
  const guardrailVersion = required('GUARDRAIL_VERSION');

  // Engine selection (ADR-0017): 'managed-kb' is the legacy engine, which no stack deploys since
  // D-109 deleted RagStack (removing the value is a D-109 follow-up); 's3-vectors' is the deployed
  // engine (classic KB on S3 Vectors + RetrieveAndGenerate - MODEL_ARN is REQUIRED: the ARN
  // of the tagged application inference profile that the stack creates, D-45, D-107).
  // REQUIRED, deliberately un-defaulted. This used to default to 'managed-kb', which fails OPEN:
  // that adapter sends no retrievalConfiguration, so the `deprecated != true` filter silently
  // stops applying (an ADR-0010 corpus-governance control), and the answerability judge below is
  // gated on 's3-vectors' so it disappears too. A dropped environment variable would have
  // downgraded retrieval and weakened refusal with no error and no alarm. Every deployment now
  // names its engine; a stack that forgets fails at cold start instead.
  const backend = required('RETRIEVAL_BACKEND');
  if (backend !== 'managed-kb' && backend !== 's3-vectors') {
    throw new Error(`RETRIEVAL_BACKEND must be 'managed-kb' or 's3-vectors' (got ${JSON.stringify(backend)})`);
  }
  // The index age (D-75) is read PER configured source. With none configured there is no index age
  // to report, and every response would carry `updatedAt: null` on a deployment that looks healthy.
  //
  // The production deploy script already rejects empty source lists, but that is a check in a
  // different program, reachable only on the sanctioned path; a raw `cdk deploy` bypasses it. A
  // property that depends on something outside the serving application is not a control - the same
  // reasoning as D-33. Scoped to the target engine because the legacy stack deliberately wires no
  // source watermarks at all and is deleted at cutover (ADR-0017).
  if (backend === 's3-vectors' && requiredFreshnessSources.length === 0) {
    throw new Error(
      'FRESHNESS_REQUIRED_SOURCES must name at least one source: with nothing to check, the index ' +
        'age on every response is unknown',
    );
  }

  // Answer generation (AnswerGenerationPort, D-68). GENERATION_PATH (ticket 16, D-100) is an
  // experiment switch on the s3-vectors engine: unset = RetrieveAndGenerate, the default and the
  // rollback; `converse` = Retrieve, optional Rerank (RERANKER_MODEL_ARN set), Converse.
  const generationPath = required('GENERATION_PATH');
  if (generationPath !== 'retrieve-and-generate' && generationPath !== 'converse') {
    throw new Error(`GENERATION_PATH must be 'retrieve-and-generate' or 'converse' (got ${JSON.stringify(generationPath)})`);
  }
  if (generationPath === 'converse' && backend !== 's3-vectors') {
    throw new Error("GENERATION_PATH 'converse' needs RETRIEVAL_BACKEND 's3-vectors'");
  }
  const rerankerModelArn = config.optional('RERANKER_MODEL_ARN');
  const generation =
    backend === 's3-vectors' && generationPath === 'converse'
      ? new ConverseGeneration(
          agentRuntime,
          deadlineAwareClient(makeBedrockRuntimeClient()),
          {
            knowledgeBaseId,
            modelArn: required('MODEL_ARN'),
            numberOfResults: optionalPositiveInt('NUMBER_OF_RESULTS'),
            suppressDeprecated: config.optional('SUPPRESS_DEPRECATED') !== 'false',
            generationTemperature: optionalTemperature('GENERATION_TEMPERATURE'), // D-57
            generationMaxTokens: optionalPositiveInt('GENERATION_MAX_TOKENS'),
          },
          rerankerModelArn ? { client: deadlineAwareClient(makeBedrockRerankClient()), modelArn: rerankerModelArn } : undefined,
        )
      : backend === 's3-vectors'
      ? new S3VectorsRetrieval(agentRuntime, {
          knowledgeBaseId,
          modelArn: required('MODEL_ARN'),
          numberOfResults: optionalPositiveInt('NUMBER_OF_RESULTS'),
          // Freshness (slice 5): suppress deprecated docs unless explicitly disabled. Toggle without
          // a code redeploy if the live S3 Vectors filter shape differs ([VERIFY] at first deploy).
          suppressDeprecated: config.optional('SUPPRESS_DEPRECATED') !== 'false',
          queryDecomposition: config.optional('QUERY_DECOMPOSITION') === 'on', // docs/14 R2, default OFF
          generationTemperature: optionalTemperature('GENERATION_TEMPERATURE'), // D-57
          generationMaxTokens: optionalPositiveInt('GENERATION_MAX_TOKENS'),
          // Slice 6: the generation prompt (attribution + recency). Built-in default unless the env
          // overrides it; GENERATION_PROMPT_TEMPLATE='off' reverts to Bedrock's default prompt, and
          // a custom value must contain both placeholders (D-58) - see resolveGenerationPromptTemplate.
          generationPromptTemplate: resolveGenerationPromptTemplate(config.optional('GENERATION_PROMPT_TEMPLATE')),
          // Ticket 15 (D-99): the non-grounding input-output guardrail, applied in-call.
          inputOutputGuardrail: { guardrailId: required('IO_GUARDRAIL_ID'), guardrailVersion: required('IO_GUARDRAIL_VERSION') },
        })
      : new BedrockRetrieval(agentRuntime, {
          knowledgeBaseId,
          foundationModel,
        });

  const router = new Router({
    generation,
    exactLookup: new DynamoExactLookup(docClient, { tableName: required('EXACT_TABLE_NAME') }),
    costGuard: new DynamoCostGuard(docClient, {
      tableName: required('COST_TABLE_NAME'),
      dailyCap: requiredPositiveInt('DAILY_CAP'),
    }),
    freshnessGate: new DynamoFreshnessGate(docClient, {
      tableName: required('FRESHNESS_TABLE_NAME'),
      requiredSources: requiredFreshnessSources,
      indexWarnAfterHours: requiredPositiveInt('INDEX_WARN_AFTER_HOURS'), // D-75
    }),
    answerPolicy: new AnswerPolicy(
      new GuardrailsGrounding(deadlineAwareClient(makeBedrockRuntimeClient()), {
        guardrailIdentifier: guardrailId,
        guardrailVersion,
      }),
      // Answerability judge (roadmap R1 / ADR-0008 amendment): ON for the s3-vectors engine (which
      // has MODEL_ARN) unless ANSWERABILITY_CHECK='off'. Turns a grounded non-answer into a
      // deterministic refusal - the fix for the measured non-deterministic-refusal gap that a top-1
      // score gate can't catch (docs/14 R1). Fails open, so a judge outage never refuses good answers.
      backend === 's3-vectors' && config.optional('ANSWERABILITY_CHECK') !== 'off'
        ? new BedrockAnswerability(deadlineAwareClient(makeBedrockRuntimeClient()), { modelArn: config.optional('ANSWERABILITY_MODEL_ARN') ?? required('MODEL_ARN') })
        : undefined,
    ),
  });

  // Feedback store: DynamoDB when a table is configured (RagRetrievalStack always passes one), else a
  // no-op, so a QueryApiConstruct built without a feedback table still composes. The legacy RagStack,
  // which had no /feedback route, was deleted (D-109).
  const feedbackTableName = config.optional('FEEDBACK_TABLE_NAME');
  const feedback: FeedbackPort = feedbackTableName
    ? new DynamoFeedback(docClient, { tableName: feedbackTableName })
    : new NoopFeedback();

  const auditLog = new CloudWatchAuditLog(deadlineAwareClient(makeCloudWatchLogsClient()), {
    logGroupName: required('AUDIT_LOG_GROUP'),
    logStreamName: required('AUDIT_LOG_STREAM'),
  });

  // API protection mode (ADR-0020, D-95). Unset is `none`, so the legacy stack, which never sets
  // it, keeps the public API. An unknown value fails here, at cold start, not open.
  const apiProtection = required('API_PROTECTION');
  if (apiProtection !== 'none' && apiProtection !== 'secret-header') {
    throw new Error(`API_PROTECTION must be 'none' or 'secret-header' (got ${JSON.stringify(apiProtection)})`);
  }
  const proxySecret =
    apiProtection === 'secret-header' ? extensionSecret(required('API_PROTECTION_SECRET_ARN'), env) : undefined;

  return { router, auditLog, feedback, ...(proxySecret ? { proxySecret } : {}) };
}
