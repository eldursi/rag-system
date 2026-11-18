// Composition root - the one place wiring is allowed to name concrete adapters (so the rest
// of the app depends only on ports). This is the FAKE wiring (the "stub router on fakes",
// slice-0 exit): the whole query path runs with zero AWS (ADR-0013). The production
// composition root (post-gate) swaps these for the AWS adapters behind the same ports.
import { Router } from './modules/router/router.js';
import { AnswerPolicy } from './modules/answering/answer-policy.js';
import { FakeRetrieval } from './adapters/fake/fake-retrieval.js';
import { FakeExactLookup } from './adapters/fake/fake-exact-lookup.js';
import { FakeCostGuard } from './adapters/fake/fake-cost-guard.js';
import { FakeGrounding } from './adapters/fake/fake-grounding.js';
import { FakeLiveData } from './adapters/fake/fake-live-data.js';
import { FakeFreshnessGate } from './adapters/fake/fake-freshness-gate.js';
import { JiraLiveData } from './adapters/jira/jira-live-data.js';
import { NoopLiveData } from './adapters/jira/noop-live-data.js';
import { makeJiraHttp } from './adapters/jira/client.js';
import type { LiveDataPort } from './modules/ports/live-data-port.js';
import type { TraceEvent } from './core/entities/entities.js';
import type { AuditLogPort } from './modules/ports/audit-log-port.js';
import type { FoundationModel } from './modules/agentic/agentic-config.js';
import { BedrockRetrieval } from './adapters/bedrock/bedrock-retrieval.js';
import { S3VectorsRetrieval, resolveGenerationPromptTemplate } from './adapters/bedrock/s3-vectors-retrieval.js';
import { GuardrailsGrounding } from './adapters/bedrock/guardrails-grounding.js';
import { BedrockAnswerability } from './adapters/bedrock/bedrock-answerability.js';
import { makeBedrockAgentRuntimeClient, makeBedrockRuntimeClient } from './adapters/bedrock/client.js';
import { DynamoExactLookup } from './adapters/dynamo/dynamo-exact-lookup.js';
import { DynamoCostGuard } from './adapters/dynamo/dynamo-cost-guard.js';
import { DynamoFreshnessGate } from './adapters/dynamo/dynamo-freshness-gate.js';
import { makeDynamoDocumentClient } from './adapters/dynamo/client.js';
import { DynamoFeedback } from './adapters/dynamo/dynamo-feedback.js';
import { NoopFeedback } from './adapters/fake/noop-feedback.js';
import type { FeedbackPort } from './modules/ports/feedback-port.js';
import { CloudWatchAuditLog } from './adapters/cloudwatch/cloudwatch-audit-log.js';
import { makeCloudWatchLogsClient } from './adapters/cloudwatch/client.js';
import { deadlineAwareClient } from './adapters/request-deadline.js';

export interface FakeAppOptions {
  readonly grounded?: boolean; // false -> exercise the graceful-refusal path
  readonly groundingTrace?: readonly TraceEvent[]; // carried into refusal audit events
  readonly dailyCap?: number; // 0 -> exercise the org-wide cost-cap block
  readonly freshnessState?: 'available' | 'paused' | 'stale' | 'unavailable';
}

// Builds the AWS-free router graph used by tests and local checks, proving the application layer
// can run without real adapters or AWS calls.
export function createFakeRouter(opts: FakeAppOptions = {}): Router {
  return new Router({
    retrieval: new FakeRetrieval(),
    exactLookup: new FakeExactLookup(),
    costGuard: new FakeCostGuard(opts.dailyCap),
    freshnessGate: new FakeFreshnessGate(opts.freshnessState),
    answerPolicy: new AnswerPolicy(new FakeGrounding(opts.grounded ?? true, opts.groundingTrace)),
    liveData: new FakeLiveData(),
  });
}

// The fully-wired production app: the Router + the AuditLogPort the serving handler needs. This is
// the ONE place production adapters are named (everything else depends on ports). Building the
// SDK clients here has no side effects / no network - calls happen only when a request arrives, so
// this stays AWS-free until used. The single-stack proof is deployed; `foundationModel` stays
// MANAGED here unless a modelArn is pinned - the FM choice is still ADR-0004/0006's open measured
// comparison, separate from ADR-0017's (now-decided) retrieval-engine choice.
export interface ProductionApp {
  readonly router: Router;
  readonly auditLog: AuditLogPort;
  readonly feedback: FeedbackPort; // the /feedback endpoint's store (eval-harvesting, ADR-0002)
}

// The answerability judge is a narrow yes/no call, so it may run on a cheaper model than
// generation. ANSWERABILITY_MODEL_ARN overrides; otherwise the judge reuses MODEL_ARN.
export function answerabilityModelArn(env: NodeJS.ProcessEnv): string {
  const arn = env.ANSWERABILITY_MODEL_ARN || env.MODEL_ARN;
  if (!arn) throw new Error('missing required env var: MODEL_ARN');
  return arn;
}

// Reads config from the environment so the same image runs per-env via CDK-injected variables.
export function createProductionApp(env: NodeJS.ProcessEnv = process.env): ProductionApp {
  const required = (name: string): string => {
    const v = env[name];
    if (!v) throw new Error(`missing required env var: ${name}`);
    return v;
  };
  // Validate numeric config at cold start so a bad value fails fast here rather than becoming a
  // runtime 502 (NaN/Infinity/whitespace would otherwise slip through Number()) - Codex MEDIUM.
  const requiredPositiveInt = (name: string): number => {
    const v = required(name).trim();
    const n = Number(v);
    if (!Number.isInteger(n) || n <= 0) {
      throw new Error(`env var ${name} must be a positive integer (got ${JSON.stringify(v)})`);
    }
    return n;
  };
  const optionalPositiveInt = (name: string): number | undefined => {
    const v = env[name];
    return v === undefined || v === '' ? undefined : requiredPositiveInt(name);
  };

  const knowledgeBaseId = required('KNOWLEDGE_BASE_ID');
  // MANAGED unless a modelArn is pinned (invariant #7) - ADR-0004/0006's open measured FM
  // comparison decides CUSTOM, not ADR-0017 (which decided the retrieval engine).
  const modelArn = env.MODEL_ARN;
  const foundationModel: FoundationModel | undefined = modelArn
    ? { type: 'CUSTOM', modelArn }
    : undefined;
  const maxAgentIteration = optionalPositiveInt('MAX_AGENT_ITERATION');
  const requiredFreshnessSources = (env.FRESHNESS_REQUIRED_SOURCES ?? '')
    .split(',')
    .map((source) => source.trim())
    .filter(Boolean);

  const agentRuntime = deadlineAwareClient(makeBedrockAgentRuntimeClient());
  const docClient = deadlineAwareClient(makeDynamoDocumentClient());
  // One guardrail id/version drives BOTH the in-call guardrail and the post-answer GroundingPort
  // (ApplyGuardrail) - docs/01 §10 / docs/11 D5.
  const guardrailId = required('GUARDRAIL_ID');
  const guardrailVersion = required('GUARDRAIL_VERSION');

  // Engine selection (ADR-0017): 'managed-kb' is the legacy live engine; 's3-vectors' is the
  // target engine (classic KB on S3 Vectors + RetrieveAndGenerate - MODEL_ARN becomes REQUIRED,
  // holding the eu. Haiku inference-profile ARN proven at the first dev deploy).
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
  // The 28-hour freshness rule (D-26) is enforced PER configured source. With none configured the
  // gate's loop runs zero times and returns `available` - so the owner's one non-negotiable safety
  // control is not weakened but absent, silently, on a deployment that looks healthy. Verified by
  // executing the adapter with an empty list: it answers {"decision":"available"}.
  //
  // The production deploy script already rejects empty source lists, but that is a check in a
  // different program, reachable only on the sanctioned path; a raw `cdk deploy` bypasses it. A
  // safety property that depends on something outside the serving application is not a control -
  // the same reasoning as D-33. Scoped to the target engine because the legacy stack deliberately
  // wires no freshness at all and is deleted at cutover (ADR-0017).
  if (backend === 's3-vectors' && requiredFreshnessSources.length === 0) {
    throw new Error(
      'FRESHNESS_REQUIRED_SOURCES must name at least one source: the freshness gate cannot enforce ' +
        'the 28-hour rule with nothing to check, and would admit every query instead',
    );
  }

  const retrieval =
    backend === 's3-vectors'
      ? new S3VectorsRetrieval(agentRuntime, {
          knowledgeBaseId,
          modelArn: required('MODEL_ARN'),
          numberOfResults: optionalPositiveInt('NUMBER_OF_RESULTS'),
          guardrail: { guardrailId, guardrailVersion },
          // Freshness (slice 5): suppress deprecated docs unless explicitly disabled. Toggle without
          // a code redeploy if the live S3 Vectors filter shape differs ([VERIFY] at first deploy).
          suppressDeprecated: env.SUPPRESS_DEPRECATED !== 'false',
          queryDecomposition: env.QUERY_DECOMPOSITION === 'on', // R2, default OFF
          // Slice 6: the generation prompt (attribution + recency). Built-in default unless the env
          // overrides it; GENERATION_PROMPT_TEMPLATE='off' reverts to Bedrock's default prompt, and
          // a custom value is validated (must contain $search_results$) - see resolveGenerationPromptTemplate.
          generationPromptTemplate: resolveGenerationPromptTemplate(env.GENERATION_PROMPT_TEMPLATE),
        })
      : new BedrockRetrieval(agentRuntime, {
          knowledgeBaseId,
          foundationModel,
          maxAgentIteration,
          guardrail: { guardrailId, guardrailVersion },
        });

  const router = new Router({
    retrieval,
    exactLookup: new DynamoExactLookup(docClient, { tableName: required('EXACT_TABLE_NAME') }),
    costGuard: new DynamoCostGuard(docClient, {
      tableName: required('COST_TABLE_NAME'),
      dailyCap: requiredPositiveInt('DAILY_CAP'),
    }),
    freshnessGate: new DynamoFreshnessGate(docClient, {
      tableName: required('FRESHNESS_TABLE_NAME'),
      requiredSources: requiredFreshnessSources,
      maxFreshnessSeconds: requiredPositiveInt('MAX_FRESHNESS_SECONDS'),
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
      backend === 's3-vectors' && env.ANSWERABILITY_CHECK !== 'off'
        ? new BedrockAnswerability(deadlineAwareClient(makeBedrockRuntimeClient()), { modelArn: answerabilityModelArn(env) })
        : undefined,
    ),
    liveData: buildLiveData(env),
  });

  // Feedback store: DynamoDB when a table is configured (RetrievalStack), else a no-op (the legacy
  // RagStack has no /feedback route, so its query Lambda must still compose without a table).
  const feedback: FeedbackPort = env.FEEDBACK_TABLE_NAME
    ? new DynamoFeedback(docClient, { tableName: env.FEEDBACK_TABLE_NAME })
    : new NoopFeedback();

  const auditLog = new CloudWatchAuditLog(deadlineAwareClient(makeCloudWatchLogsClient()), {
    logGroupName: required('AUDIT_LOG_GROUP'),
    logStreamName: required('AUDIT_LOG_STREAM'),
  });

  return { router, auditLog, feedback };
}

// Selects the live Jira adapter (ticket #13). The live tier is WIRED but OFF until Jira is
// configured: only when JIRA_BASE_URL + JIRA_EMAIL + JIRA_API_TOKEN are ALL present do we build
// the real JiraLiveData; otherwise NoopLiveData returns nothing and the exact tier answers from
// documents alone. Kept env-driven (not a hard require) so the system stays local-first - the
// owner supplies Jira config when they want live enrichment. [Follow-up when enabling Jira: inject
// JIRA_API_TOKEN from Secrets Manager rather than a plain env var, mirroring the Confluence secret.]
function buildLiveData(env: NodeJS.ProcessEnv): LiveDataPort {
  const baseUrl = env.JIRA_BASE_URL;
  const email = env.JIRA_EMAIL;
  const apiToken = env.JIRA_API_TOKEN;
  if (!baseUrl || !email || !apiToken) return new NoopLiveData();
  return new JiraLiveData(makeJiraHttp({ baseUrl, email, apiToken }));
}
