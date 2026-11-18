// RetrievalStack (ADR-0016/0017): owns the judgment - /query REST API (public, ADR-0019), the query
// Lambda composed on the S3 Vectors engine, Guardrail + AnswerPolicy grounding, cost guard +
// kill-switch + Budgets circuit breaker, and the audit log. One-way dependency on IngestionStack
// (KB id + exact table only - docs/11 Part 1's trimmed export surface).
import { App, Stack, RemovalPolicy, Token, type StackProps } from 'aws-cdk-lib';
import { Table, AttributeType, BillingMode } from 'aws-cdk-lib/aws-dynamodb';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';
import { QueryApiConstruct } from './constructs/query-api-construct.js';
import { CostControlConstruct } from './constructs/cost-control-construct.js';
import { ObservabilityConstruct } from './constructs/observability-construct.js';
import { EvaluationScheduleConstruct } from './constructs/evaluation-schedule-construct.js';
import { DEFAULT_DAILY_CAP, parseBoolean, parseOrigins,parsePositiveInteger, parseOptionalPositiveInteger, parseOptionalUnitInterval, parseGenerationTemperature, parseGenerationMaxTokens, parseIndexWarnAfterHours, assertEuModelArn } from './config.js';
import type { IngestionStack } from './ingestion-stack.js';

export interface RetrievalStackProps extends StackProps {
  // Cross-stack inputs (from IngestionStack): the S3 Vectors KB and the exact-lookup table.
  readonly knowledgeBaseId: string;
  readonly exactTable: ITable;
  readonly freshnessTable: ITable;
  readonly freshnessSources: readonly string[];
  // The shared ops-alerts topic owned by IngestionStack (design Part 4): API/Lambda/cost-breaker
  // alarms publish here. Optional so a standalone RetrievalStack still synths (no alarms then).
  readonly opsTopic?: ITopic;
  readonly removalPolicy?: RemovalPolicy;
  readonly dailyCap?: number;
  readonly allowedOrigins?: readonly string[];
  // The eu. Haiku inference-profile ARN for RetrieveAndGenerate (context `modelArn`). Optional at
  // synth so the local checkpoint needs no AWS facts; WITHOUT it the query Lambda fails fast at
  // cold start ("missing required env var: MODEL_ARN") - provide the PROVEN ARN before invoking
  // (working agreement: never invent a model ID).
  readonly modelArn?: string;
  // Optional cheaper model for the answerability judge (context `answerabilityModelArn`); unset = modelArn.
  readonly answerabilityModelArn?: string;
  // GET / query console (ticket 20, D-51). Default true (dev); buildRetrievalStack passes false in prod.
  readonly queryConsole?: boolean;
}

export class RetrievalStack extends Stack {
  constructor(scope: Construct, id: string, props: RetrievalStackProps) {
    super(scope, id, props);
    if (!Token.isUnresolved(this.region) && this.region !== 'eu-west-1') {
      throw new Error(`RagRetrievalStack must deploy to eu-west-1 (invariant #1); got ${this.region}`);
    }
    const removalPolicy = props.removalPolicy ?? RemovalPolicy.DESTROY;
    const dailyCap = parsePositiveInteger(props.dailyCap ?? this.node.tryGetContext('dailyCap'), DEFAULT_DAILY_CAP);
    const allowedOrigins = parseOrigins(props.allowedOrigins ?? this.node.tryGetContext('allowedOrigins'));
    const modelArn = props.modelArn ?? (this.node.tryGetContext('modelArn') as string | undefined);
    const answerabilityModelArn =
      props.answerabilityModelArn ?? (this.node.tryGetContext('answerabilityModelArn') as string | undefined);
    if (modelArn) assertEuModelArn(modelArn, 'modelArn');
    if (answerabilityModelArn) assertEuModelArn(answerabilityModelArn, 'answerabilityModelArn');
    // s3-vectors runtime toggles from CDK context (Codex Low - first-class IaC escape hatches):
    //   --context numberOfResults=20 / suppressDeprecated=false / generationPromptTemplate=off
    const numberOfResults = parseOptionalPositiveInteger(
      this.node.tryGetContext('numberOfResults'),
      'numberOfResults',
    );
    const suppressDeprecatedCtx = this.node.tryGetContext('suppressDeprecated');
    const suppressDeprecated = suppressDeprecatedCtx === undefined
      ? undefined
      : String(suppressDeprecatedCtx) === 'true'
        ? true
        : String(suppressDeprecatedCtx) === 'false'
          ? false
          : (() => { throw new Error('suppressDeprecated context must be true or false'); })();
    const generationPromptTemplate = this.node.tryGetContext('generationPromptTemplate') as string | undefined;
    const generationTemperature = parseGenerationTemperature(this.node.tryGetContext('generationTemperature')); // D-57
    const generationMaxTokens = parseGenerationMaxTokens(this.node.tryGetContext('generationMaxTokens'));

    // Org-wide cost counter + kill-switch (DynamoCostGuard). The cap now meters
    // RetrieveAndGenerate calls - same port, widened trigger (docs/11 D4).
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
      removalPolicy,
    });

    // Immutable audit sink (ADR-0009 no-SSO substitute). Name differs from the legacy stack's
    // /rag/audit so both stacks can coexist until cutover deletes RagStack.
    const auditLogGroup = new LogGroup(this, 'AuditLogGroup', {
      logGroupName: '/rag/audit-retrieval',
      retention: RetentionDays.ONE_MONTH,
      removalPolicy,
    });

    const queryApi = new QueryApiConstruct(this, 'QueryApi', {
      backend: 's3-vectors',
      knowledgeBaseId: props.knowledgeBaseId,
      modelArn,
      answerabilityModelArn,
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
      opsTopic: props.opsTopic,
      apiProtection: this.node.tryGetContext('apiProtection'),
      tracingAndAccessLogs: true,
      queryConsole: props.queryConsole ?? true,
      numberOfResults,
      suppressDeprecated,
      generationPromptTemplate,
      generationTemperature,
      generationMaxTokens,
      queryDecomposition: this.node.tryGetContext('queryDecomposition') === undefined
        ? undefined
        : this.node.tryGetContext('queryDecomposition') === 'on'
          ? true
          : this.node.tryGetContext('queryDecomposition') === 'off'
            ? false
            : (() => { throw new Error('queryDecomposition context must be on or off'); })(),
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

// Kept separate from buildApp() so tests can build the pair cheaply.
export function buildRetrievalStack(app: App, ingestion: IngestionStack, isProd: boolean): RetrievalStack {
  // Namespaced 'Rag*' to coexist with project-agent's stacks in the shared account (decision-log D-21).
  return new RetrievalStack(app, 'RagRetrievalStack', {
    env: { region: 'eu-west-1' },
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
