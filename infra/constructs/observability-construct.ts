// ObservabilityConstruct (ticket 22, D-76; GenAI Lens GENOPS02-BP01/BP02, GENOPS03-BP02): metrics
// derived from the /query audit record, one dashboard, and the alarms the query-API construct does
// not already own (Bedrock throttles, Refusal rate, audit-delivery failures, and since D-94 the
// first `cost/over-cap` and `retrieval/permanent` record). The audit record is
// the source: each metric filter reads a JSON field `handler.ts` writes, so a metric and the audit
// trail cannot disagree. The index-age metric and stale-index alarm belong to the freshness work
// (ticket 09), not here.
import { Duration } from 'aws-cdk-lib';
import {
  Dashboard, GraphWidget, MathExpression, Metric, TreatMissingData, type IMetric,
} from 'aws-cdk-lib/aws-cloudwatch';
import { FilterPattern, MetricFilter, QueryDefinition, QueryString, type ILogGroup } from 'aws-cdk-lib/aws-logs';
import type { RestApi } from 'aws-cdk-lib/aws-apigateway';
import type { Function as LambdaFunction } from 'aws-cdk-lib/aws-lambda';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { opsAlarm } from './ops-alarm.js';
import type { QueryAuditEvent, QueryAuditOutcome } from '../../src/modules/ports/audit-log-port.js';
import type { AppError } from '../../src/core/errors/errors.js';

export const QUERY_METRICS_NAMESPACE = 'RagSystem/Query';

// D-76: the Refusal rate counts only from this many answered-or-refused queries per hour, and
// pages at this percentage.
const REFUSAL_RATE_MIN_QUERIES = 5;
const REFUSAL_RATE_ALARM_PERCENT = 50;
// Bedrock throttles per 5-minute period before ops is paged. Not calibrated: [VERIFY] after the
// first weeks of real traffic.
const BEDROCK_THROTTLE_ALARM_THRESHOLD = 5;
// D-94: these error kinds stop every question, and at a cap of 40 questions a day the 5xx alarm
// (5 per 5 min) rarely fires, so one audit record in 5 minutes pages ops.
const STOP_EVERY_QUESTION_ALARM_THRESHOLD = 1;

// 1 priced model: its application inference profile id (the ModelId dimension of Bedrock's token
// metrics) and its prices from deployment/unit-prices.json (D-153).
export interface ModelCost {
  readonly profileId: string;
  readonly inputUsdPerMillion: number;
  readonly outputUsdPerMillion: number;
}

export interface ObservabilityConstructProps {
  readonly auditLogGroup: ILogGroup;
  readonly queryFn: LambdaFunction;
  readonly api: RestApi;
  // Alarms are created only with a topic, like the query-API alarms; the dashboard always is.
  readonly opsTopic?: ITopic;
  // D-153: the cost widgets appear only when every model in use has a price.
  readonly modelCosts?: readonly ModelCost[];
  readonly guardrails?: ReadonlyArray<{ readonly arn: string; readonly version: string }>;
}

export class ObservabilityConstruct extends Construct {
  constructor(scope: Construct, id: string, props: ObservabilityConstructProps) {
    super(scope, id);
    const period = Duration.minutes(5);
    const fromAudit = (metricName: string, filterPattern: ReturnType<typeof FilterPattern.exists>, metricValue = '1', dimensions?: Record<string, string>) => {
      const filter = new MetricFilter(this, `${metricName}Filter`, {
        logGroup: props.auditLogGroup,
        metricNamespace: QUERY_METRICS_NAMESPACE,
        metricName,
        filterPattern,
        metricValue,
        dimensions,
      });
      return filter.metric({ period, statistic: 'Sum' });
    };

    // Ticket 80, D-171: the weekly unanswered-questions report. A saved query stores no time range,
    // so the name says "7 days" and the person who runs it picks that range. It is read in the console
    // only: it shows question text, so no widget, export or email (D-167, 1-month retention).
    new QueryDefinition(this, 'UnansweredQuestionsQuery', {
      queryDefinitionName: 'RAG unanswered questions (run for 7 days)',
      queryString: new QueryString({
        filterStatements: [
          "outcome = 'refused'",
          // The first trace event is the refusal reason. `guardrail-intervened/*` is left out on purpose.
          "trace.0.type in ['no-evidence', 'answerability']",
        ],
        stats: 'count(*) as asks, max(@timestamp) as lastAsked by tolower(trim(queryText)) as question',
        sort: 'asks desc',
        limit: 100,
      }),
      logGroups: [props.auditLogGroup],
    });

    // The field names and values come from the audit record type (src/modules/ports/audit-log-port.ts):
    // a renamed field or outcome fails tsc here, not silently in the deployed filter (review #6).
    const field = (name: keyof QueryAuditEvent) => `$.${name}`;
    const outcomeIs = (outcome: QueryAuditOutcome) => FilterPattern.stringValue(field('outcome'), '=', outcome);
    const errorKindIs = (kind: AppError['kind']) => FilterPattern.stringValue(field('errorKind'), '=', kind);
    const answered = fromAudit('Answered', outcomeIs('answered'));
    const refused = fromAudit('Refused', outcomeIs('refused'));
    const errors = fromAudit('Errors', outcomeIs('error'));
    const latency = fromAudit('Latency', FilterPattern.exists(field('latencyMs')), field('latencyMs'));
    const contextUsage = fromAudit('ContextUsagePercent', FilterPattern.exists(field('contextUsagePercent')), field('contextUsagePercent'));
    fromAudit('QueriesByTier', FilterPattern.exists(field('tier')), '1', { Tier: field('tier') });
    // D-94: the error kinds that stop every question, read from `errorKind` in the audit record.
    const capReached = fromAudit('CapReached', errorKindIs('cost/over-cap'));
    const permanentRetrievalErrors = fromAudit('PermanentRetrievalErrors', errorKindIs('retrieval/permanent'));

    // The edge logs this marker (`AUDIT_DELIVERY_FAILED` in src/adapters/serving/lambda-handler.ts;
    // the fitness test pins the two together) when an audit write fails: a best-effort rejected
    // request, or a fail-closed answered one that then withholds the answer (review M10, D-105).
    // Lambda writes text-format lines, so this is a term match, not a JSON pattern.
    const auditDeliveryFailed = new MetricFilter(this, 'AuditDeliveryFailedFilter', {
      logGroup: props.queryFn.logGroup,
      metricNamespace: QUERY_METRICS_NAMESPACE,
      metricName: 'AuditDeliveryFailed',
      filterPattern: FilterPattern.literal('"audit-delivery-failed"'),
      metricValue: '1',
    }).metric({ period, statistic: 'Sum' });

    // Refusals per answered-or-refused query, in percent. Below REFUSAL_RATE_MIN_QUERIES in the
    // period the rate reads 0, so one refused question at night does not page anyone.
    const refusalRate = new MathExpression({
      expression: `IF((FILL(a,0)+FILL(r,0)) >= ${REFUSAL_RATE_MIN_QUERIES}, 100*FILL(r,0)/(FILL(a,0)+FILL(r,0)), 0)`,
      usingMetrics: { a: answered, r: refused },
      period: Duration.hours(1),
      label: 'Refusal rate (%)',
    });

    // All Bedrock runtime throttles in the account and Region, without the ModelId dimension:
    // AWS publishes both and states that a dimensioned query undercounts. [VERIFY] at the first dev
    // deploy that throttled RetrieveAndGenerate generations appear here; the documented operations
    // are Converse, ConverseStream, InvokeModel and InvokeModelWithResponseStream.
    // https://docs.aws.amazon.com/bedrock/latest/userguide/monitoring-runtime-metrics.html
    const bedrockThrottles = new Metric({
      namespace: 'AWS/Bedrock',
      metricName: 'InvocationThrottles',
      period,
      statistic: 'Sum',
    });

    new Dashboard(this, 'Dashboard', {
      widgets: [
        [
          graph('Latency (ms, from the audit record)', [
            latency.with({ statistic: 'p50', label: 'p50' }),
            latency.with({ statistic: 'p95', label: 'p95' }),
          ]),
          graph('Outcomes', [answered, refused, errors]),
          graph('Refusal rate (%)', [refusalRate]),
        ],
        [
          graph('Queries by tier', [new MathExpression({
            expression: `SEARCH('{${QUERY_METRICS_NAMESPACE},Tier} MetricName="QueriesByTier"', 'Sum', ${period.toSeconds()})`,
            label: '',
            period,
          })]),
          graph('Context usage (%)', [contextUsage.with({ statistic: 'Average' })]),
          graph('Bedrock throttles', [bedrockThrottles]),
        ],
        [
          graph('Query Lambda', [
            props.queryFn.metricErrors({ period }),
            props.queryFn.metricThrottles({ period }),
          ]),
          graph('API 4xx / 5xx', [
            props.api.metricClientError({ period, statistic: 'Sum' }),
            props.api.metricServerError({ period, statistic: 'Sum' }),
          ]),
          graph('Audit delivery failures (rejected requests)', [auditDeliveryFailed]),
        ],
        costWidgets(answered, props.modelCosts, props.guardrails),
      ],
    });

    if (props.opsTopic) {
      const topic = props.opsTopic;
      opsAlarm(this, 'BedrockThrottlesAlarm', {
        topic,
        metric: bedrockThrottles,
        threshold: BEDROCK_THROTTLE_ALARM_THRESHOLD,
        alarmDescription: 'Bedrock runtime throttling model invocations (all models in the Region)',
      });
      opsAlarm(this, 'RefusalRateAlarm', {
        topic,
        metric: refusalRate,
        threshold: REFUSAL_RATE_ALARM_PERCENT,
        alarmDescription: `Refusal rate at or above ${REFUSAL_RATE_ALARM_PERCENT}% over 1 hour (retrieval or grounding regression)`,
        treatMissingData: TreatMissingData.NOT_BREACHING,
      });
      opsAlarm(this, 'AuditDeliveryFailedAlarm', {
        topic,
        metric: auditDeliveryFailed,
        threshold: 1,
        alarmDescription: 'Query audit records not delivered (a rejected-request write failed, or an answered query failed closed)',
      });
      opsAlarm(this, 'CapReachedAlarm', {
        topic,
        metric: capReached,
        threshold: STOP_EVERY_QUESTION_ALARM_THRESHOLD,
        alarmDescription: 'cost/over-cap: the org-wide daily query allowance is spent; every user gets 429 until 00:00 UTC',
      });
      opsAlarm(this, 'PermanentRetrievalErrorsAlarm', {
        topic,
        metric: permanentRetrievalErrors,
        threshold: STOP_EVERY_QUESTION_ALARM_THRESHOLD,
        alarmDescription: 'retrieval/permanent: Bedrock refuses every question (Legacy or revoked model, or a wrong KB id); every user gets 502',
      });
    }
  }
}

function graph(title: string, left: IMetric[]): GraphWidget {
  return new GraphWidget({ title, left, width: 8 });
}

// D-153 (ticket 75, COST02-BP02): model cost per day and per answered question, and guardrail text
// units per day. Model cost is exact: Bedrock's token metrics per application profile include the
// calls inside RetrieveAndGenerate (dev, 2026-11-25). Guardrail units stay counts: the per-guardrail
// metric has no policy split, and the policies have different prices.
function costWidgets(
  answered: IMetric,
  modelCosts: readonly ModelCost[] | undefined,
  guardrails: ReadonlyArray<{ readonly arn: string; readonly version: string }> | undefined,
): GraphWidget[] {
  const day = Duration.days(1);
  const widgets: GraphWidget[] = [];
  if (modelCosts && modelCosts.length > 0) {
    const tokens: Record<string, IMetric> = {};
    const terms = modelCosts.map((m, i) => {
      const metric = (metricName: string) => new Metric({
        namespace: 'AWS/Bedrock', metricName, dimensionsMap: { ModelId: m.profileId }, statistic: 'Sum', period: day,
      });
      tokens[`in${i}`] = metric('InputTokenCount');
      tokens[`out${i}`] = metric('OutputTokenCount');
      return `FILL(in${i},0)*${m.inputUsdPerMillion}+FILL(out${i},0)*${m.outputUsdPerMillion}`;
    });
    const cost = `(${terms.join('+')})/1000000`;
    widgets.push(
      graph('Model cost per day (USD)', [new MathExpression({
        expression: cost, usingMetrics: tokens, period: day, label: 'Model cost per day (USD)',
      })]),
      graph('Model cost per answered question (USD)', [new MathExpression({
        expression: `IF(FILL(a,0) > 0, ${cost}/FILL(a,0), 0)`,
        usingMetrics: { ...tokens, a: answered },
        period: day,
        label: 'Model cost per answered question (USD)',
      })]),
    );
  }
  if (guardrails && guardrails.length > 0) {
    widgets.push(graph('Guardrail text units per day (count, not USD)', guardrails.map((g) => new Metric({
      namespace: 'AWS/Bedrock/Guardrails',
      metricName: 'TextUnitCount',
      dimensionsMap: { GuardrailArn: g.arn, GuardrailVersion: g.version },
      statistic: 'Sum',
      period: day,
    }))));
  }
  return widgets;
}
