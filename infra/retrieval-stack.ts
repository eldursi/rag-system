// RetrievalStack (ADR-0016/0017): owns the judgment - /query REST API (public, ADR-0019), the query
// Lambda composed on the S3 Vectors engine, Guardrail + AnswerPolicy grounding, cost guard +
// kill-switch + Budgets circuit breaker, and the audit log. One-way dependency on IngestionStack:
// knowledgeBaseId, exactTable, freshnessTable, freshnessSources and the shared opsTopic, nothing more.
import { App, Stack, RemovalPolicy, type StackProps } from 'aws-cdk-lib';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CfnApplicationInferenceProfile } from 'aws-cdk-lib/aws-bedrock';
import { Table, AttributeType, BillingMode } from 'aws-cdk-lib/aws-dynamodb';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import { QueryApiConstruct, parseGenerationPath } from './constructs/query-api-construct.js';
import { CostControlConstruct } from './constructs/cost-control-construct.js';
import { ObservabilityConstruct } from './constructs/observability-construct.js';
import { EvaluationScheduleConstruct } from './constructs/evaluation-schedule-construct.js';
import { DEFAULT_DAILY_CAP, ENV, parseBoolean, parseOnOff, parseOrigins, parsePositiveInteger, parseOptionalPositiveInteger, parseOptionalUnitInterval, parseGenerationTemperature, parseGenerationMaxTokens, parseIndexWarnAfterHours, assertEuModelArn, COST_TAG_KEY, COST_TAG_VALUE } from './config.js';
import { assertEuWest1 } from './region.js';
import type { IngestionStack } from './ingestion-stack.js';

export interface RetrievalStackProps extends StackProps {
  // Cross-stack inputs (from IngestionStack): the S3 Vectors KB, the exact-lookup table, and the
  // freshness table with its sources.
  readonly knowledgeBaseId: string;
  readonly exactTable: ITable;
  readonly freshnessTable: ITable;
  readonly freshnessSources: readonly string[];
  // The shared ops-alerts topic owned by IngestionStack (D-76): API/Lambda/cost-breaker
  // alarms publish here. Optional so a standalone RetrievalStack still synths (no alarms then).
  readonly opsTopic?: ITopic;
  readonly removalPolicy?: RemovalPolicy;
  readonly dailyCap?: number;
  readonly allowedOrigins?: readonly string[];
  // The generation source profile ARN (context `modelArn`, D-45): the eu. system profile. The stack
  // copies it into a tagged application inference profile (D-107). Optional at synth so the
  // local checkpoint needs no AWS facts; WITHOUT it the query Lambda fails fast at cold start
  // ("missing required env var: MODEL_ARN"). AGENTS.md rule 2: no model ID in code.
  readonly modelArn?: string;
  // Optional cheaper model for the answerability judge (context `answerabilityModelArn`); unset = modelArn.
  readonly answerabilityModelArn?: string;
  // GET / query console (ticket 20, D-51). Default true (dev); buildRetrievalStack passes false in prod.
  readonly queryConsole?: boolean;
}

const GENERATION_PROMPT_FILE = join(dirname(fileURLToPath(import.meta.url)), 'prompts', 'generation-prompt.txt');

export class RetrievalStack extends Stack {
  constructor(scope: Construct, id: string, props: RetrievalStackProps) {
    super(scope, id, props);
    assertEuWest1(this);
    const removalPolicy = props.removalPolicy ?? RemovalPolicy.DESTROY;
    const dailyCap = parsePositiveInteger(props.dailyCap ?? this.node.tryGetContext('dailyCap'), DEFAULT_DAILY_CAP, 'dailyCap');
    const allowedOrigins = parseOrigins(props.allowedOrigins ?? this.node.tryGetContext('allowedOrigins'));
    const modelArn = props.modelArn ?? (this.node.tryGetContext('modelArn') as string | undefined);
    const answerabilityModelArn =
      props.answerabilityModelArn ?? (this.node.tryGetContext('answerabilityModelArn') as string | undefined);
    if (modelArn) assertEuModelArn(modelArn, 'modelArn');
    if (answerabilityModelArn) assertEuModelArn(answerabilityModelArn, 'answerabilityModelArn');
    // D-107: the stack copies each source profile into an application inference profile tagged
    // project=rag-system, so the budget sees model spend. The query Lambda calls the copy.
    const generationProfile = modelArn ? taggedProfile(this, 'GenerationProfile', 'generation', modelArn) : undefined;
    const answerabilityProfile = answerabilityModelArn && answerabilityModelArn !== modelArn
      ? taggedProfile(this, 'AnswerabilityProfile', 'answerability', answerabilityModelArn)
      : generationProfile && answerabilityModelArn ? generationProfile : undefined;
    // s3-vectors runtime toggles from CDK context:
    //   --context numberOfResults=20 / suppressDeprecated=false / generationPromptTemplate=off
    const numberOfResults = parseOptionalPositiveInteger(
      this.node.tryGetContext('numberOfResults'),
      'numberOfResults',
    );
    const suppressDeprecatedCtx: unknown = this.node.tryGetContext('suppressDeprecated');
    const suppressDeprecated = suppressDeprecatedCtx === undefined
      ? undefined
      : parseBoolean(suppressDeprecatedCtx, true, 'suppressDeprecated context');
    // D-129: dev (context env=dev, set by scripts/deploy-dev.sh) uses the checked-in custom prompt unless the
    // context says otherwise (`generationPromptTemplate=off` switches back). Production passes the value
    // from deployment/production.json ('off') and never reads the file.
    const generationPromptContext = this.node.tryGetContext('generationPromptTemplate') as string | undefined;
    const generationPromptTemplate = generationPromptContext
      ?? (this.node.tryGetContext('env') === 'dev' ? readFileSync(GENERATION_PROMPT_FILE, 'utf8').trim() : undefined);
    const generationTemperature = parseGenerationTemperature(this.node.tryGetContext('generationTemperature')); // D-57
    const generationMaxTokens = parseGenerationMaxTokens(this.node.tryGetContext('generationMaxTokens'));

    // Org-wide cost counter + kill-switch (DynamoCostGuard). The cap meters RetrieveAndGenerate
    // calls (ADR-0007, D-14).
    const costTable = new Table(this, 'CostTable', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      removalPolicy,
    });

    // Feedback store (the /feedback endpoint): one item per answer (pk = traceId), harvested later
    // into the eval golden set (ADR-0002). RETAIN in prod so verdicts survive a stack replacement.
    const feedbackTable = new Table(this, 'FeedbackTable', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl', // raw feedback is eligible for deletion after 30 days (adapter writes it)
      // D-115: point-in-time recovery in production only; verdicts cannot be rebuilt.
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: removalPolicy === RemovalPolicy.RETAIN },
      removalPolicy,
    });

    // Immutable audit sink (ADR-0009 no-SSO substitute). The name differs from the deleted legacy
    // stack's /rag/audit (D-109); renaming it would replace the log group.
    const auditLogGroup = new LogGroup(this, 'AuditLogGroup', {
      logGroupName: '/rag/audit-retrieval',
      retention: RetentionDays.ONE_MONTH,
      removalPolicy,
    });

    const queryApi = new QueryApiConstruct(this, 'QueryApi', {
      knowledgeBaseId: props.knowledgeBaseId,
      modelArn: generationProfile?.arn ?? modelArn,
      answerabilityModelArn: answerabilityProfile?.arn ?? answerabilityModelArn,
      // The role must invoke the source profiles too (bedrock:InvokeModel on an application
      // profile also checks its source).
      modelSourceArns: [generationProfile, answerabilityProfile].flatMap((p) => (p ? [p.source] : [])),
      answerabilityCheck: parseOnOff(this.node.tryGetContext('answerabilityCheck'), 'answerabilityCheck'), // D-104
      costTable,
      feedbackTable,
      exactTable: props.exactTable,
      freshnessTable: props.freshnessTable,
      freshnessSources: props.freshnessSources,
      indexWarnAfterHours: parseIndexWarnAfterHours(this.node.tryGetContext('indexWarnAfterHours')), // D-75
      auditLogGroup,
      dailyCap,
      allowedOrigins,
      groundingThreshold: parseOptionalUnitInterval(this.node.tryGetContext('groundingThreshold')),
      guardrailTier: this.node.tryGetContext('guardrailTier'), // ticket 15, D-99
      opsTopic: props.opsTopic,
      apiProtection: this.node.tryGetContext('apiProtection'),
      tracingAndAccessLogs: true,
      queryConsole: props.queryConsole ?? true,
      numberOfResults,
      suppressDeprecated,
      generationPromptTemplate,
      generationTemperature,
      generationMaxTokens,
      queryDecomposition: parseOnOff(this.node.tryGetContext('queryDecomposition'), 'queryDecomposition'),
      generationPath: parseGenerationPath(this.node.tryGetContext('generationPath')), // D-100, default off
      rerankerModelArn: (this.node.tryGetContext('rerankerModelArn') as string | undefined) || undefined,
    });

    // Metrics from the audit record, one dashboard, throttle/Refusal/audit-delivery alarms (D-76).
    new ObservabilityConstruct(this, 'Observability', {
      auditLogGroup,
      queryFn: queryApi.queryFn,
      api: queryApi.api,
      opsTopic: props.opsTopic,
    });

    // Money backstop: monthly Budgets alarm → circuit-breaker → flips the kill-switch item (#14,
    // D-84); the daily budget and the anomaly monitor only alert the ops topic.
    new CostControlConstruct(this, 'CostControl', {
      costTable,
      opsTopic: props.opsTopic,
      dailyBudgetUsd: parseOptionalPositiveInteger(this.node.tryGetContext('dailyBudgetUsd'), 'dailyBudgetUsd'),
      monthlyBudgetUsd: parseOptionalPositiveInteger(this.node.tryGetContext('monthlyBudgetUsd'), 'monthlyBudgetUsd'),
      organizationManagementAccount: parseBoolean(this.node.tryGetContext('organizationManagementAccount'), false),
      anomalyMonitorArn: (this.node.tryGetContext('anomalyMonitorArn') as string | undefined) || undefined,
    });

    // Scheduled evaluation run through /query (D-83), opt-in: each run spends daily-cap units.
    const evalSchedule = this.node.tryGetContext('evalSchedule') as string | undefined;
    if (evalSchedule !== undefined) {
      new EvaluationScheduleConstruct(this, 'EvaluationSchedule', {
        scheduleExpression: String(evalSchedule),
        api: queryApi.api,
        auditLogGroup,
      });
    }
  }
}

// One tagged application inference profile copied from `sourceArn` (D-107). A source that is
// already an application profile (a deployer made one by hand) passes through unwrapped.
// The name holds a hash of the source: CloudFormation replaces the profile when its source changes,
// and it cannot create the new profile under a name the old one still holds.
function taggedProfile(scope: Stack, id: string, role: string, sourceArn: string): { arn: string; source: string } | undefined {
  if (sourceArn.includes(':application-inference-profile/')) return undefined;
  const hash = createHash('sha256').update(sourceArn).digest('hex').slice(0, 8);
  const profile = new CfnApplicationInferenceProfile(scope, id, {
    inferenceProfileName: `${scope.stackName}-${role}-${hash}`,
    modelSource: { copyFrom: sourceArn },
    tags: [{ key: COST_TAG_KEY, value: COST_TAG_VALUE }],
  });
  return { arn: profile.attrInferenceProfileArn, source: sourceArn };
}

// Kept separate from buildApp() so tests can build the pair cheaply.
export function buildRetrievalStack(app: App, ingestion: IngestionStack, isProd: boolean): RetrievalStack {
  // Namespaced 'Rag*' to coexist with project-agent's stacks in the shared account (decision-log D-21).
  return new RetrievalStack(app, 'RagRetrievalStack', {
    env: ENV,
    terminationProtection: isProd,
    removalPolicy: isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    knowledgeBaseId: ingestion.knowledgeBaseId,
    exactTable: ingestion.exactTable,
    freshnessTable: ingestion.freshnessTable,
    freshnessSources: ingestion.freshnessSources,
    opsTopic: ingestion.opsTopic, // one shared ops-alerts topic across both stacks
    queryConsole: !isProd,
  });
}
