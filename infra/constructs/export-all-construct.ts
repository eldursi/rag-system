// ExportAll: the export machine of Shape C (design 69 v5.3, section 4.2, slice 69c). 1 Parallel branch
// per source (`exportBranch`), then 1 `StartIngestAll` with the same execution name (D21). Not wired
// into any stack yet: 69e adds the schedule and the cutover. Tests: tests/fitness/sync-machines.fitness.test.ts.
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import { LogLevel, Choice, Condition, DefinitionBody, Fail, JsonPath, Parallel, StateMachine, Succeed, TaskInput, type IStateMachine } from 'aws-cdk-lib/aws-stepfunctions';
import { StepFunctionsStartExecution } from 'aws-cdk-lib/aws-stepfunctions-tasks';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { opsLogGroup } from './log-retention.js';
import { notify, exportBranch, releaseLock } from './sync-steps.js';
import { SNS_RETRY, SYNC_TIMING } from './sync-timing.js';

export interface ExportAllProps {
  /** 1 entry per source, in configured order (the IngestAll input keeps this order). */
  readonly branches: readonly { readonly source: string; readonly exportFn: IFunction }[];
  readonly topic: ITopic;
  readonly ingestAll: IStateMachine;
}

export class ExportAll extends Construct {
  readonly stateMachine: StateMachine;

  constructor(scope: Construct, id: string, props: ExportAllProps) {
    super(scope, id);
    const { branches, topic, ingestAll } = props;
    const owner = JsonPath.format('export#{}', JsonPath.stringAt('$$.Execution.Name'));

    const exportAllFailed = new Fail(this, 'ExportAllFailed');
    const exportAllSucceeded = new Succeed(this, 'ExportAllSucceeded');
    const anyExportFailed = new Choice(this, 'AnyExportFailed?')
      .when(Condition.or(...branches.map((_, i) => outcomeIs(i, 'failed'))), exportAllFailed)
      .otherwise(exportAllSucceeded);

    // StartIngestAll holds no lock, so no release is needed whatever it returns (section 4.2).
    const ingestNotStarted = new Fail(this, 'IngestAllNotStarted');
    const notifyNotStarted = notify(this, 'NotifyIngestNotStarted', {
      topic, subject: 'RAG sync: IngestAll did not start', source: 'all',
    });
    notifyNotStarted.addCatch(ingestNotStarted, { resultPath: JsonPath.DISCARD }).next(ingestNotStarted);
    const startIngestAll = new StepFunctionsStartExecution(this, 'StartIngestAll', {
      stateMachine: ingestAll,
      name: JsonPath.stringAt('$$.Execution.Name'),
      input: TaskInput.fromObject({ version: 2, sources: JsonPath.listAt('$.branches') }),
      associateWithParent: true,
      resultPath: JsonPath.DISCARD,
    });
    startIngestAll.addRetry({ ...SNS_RETRY, errors: ['States.TaskFailed'] }); // same name and input: idempotent
    startIngestAll
      .addCatch(anyExportFailed, { errors: ['StepFunctions.ExecutionAlreadyExistsException'], resultPath: JsonPath.DISCARD })
      .addCatch(notifyNotStarted, { resultPath: '$.error' });

    const anyExportUsable = new Choice(this, 'AnyExportUsable?')
      .when(Condition.or(...branches.map((_, i) => outcomeIs(i, 'ok')), ...branches.map((_, i) => outcomeIs(i, 'incomplete'))), startIngestAll)
      .otherwise(anyExportFailed);
    startIngestAll.next(anyExportFailed);

    // A branch never fails by design; this catch covers what no branch catch can (for example a result
    // over the state size limit). Each release waits for a running batch call (section 3.4).
    const notifyAborted = notify(this, 'NotifyExportsAborted', { topic, subject: 'RAG sync: export aborted', source: 'all' });
    notifyAborted.addCatch(exportAllFailed, { resultPath: JsonPath.DISCARD }).next(exportAllFailed);
    const aborts = branches.map(({ source, exportFn }) => {
      const release = releaseLock(this, `ReleaseOnAbort-${source}`, { exportFn, source, owner });
      return release.addCatch(notifyAborted, { resultPath: '$.error' }); // a failed release still notifies
    });
    aborts.forEach((release, i) => release.next(aborts[i + 1] ?? notifyAborted));

    const exports = new Parallel(this, 'Exports', { resultPath: '$.branches' });
    for (const { source, exportFn } of branches) exports.branch(exportBranch(this, { source, exportFn, topic }));
    exports.addCatch(aborts[0]!, { resultPath: '$.error' });

    this.stateMachine = new StateMachine(this, 'Machine', {
      definitionBody: DefinitionBody.fromChainable(exports.next(anyExportUsable)),
      timeout: SYNC_TIMING.exportAllTimeout,
      logs: { destination: opsLogGroup(this, 'Logs'), level: LogLevel.ERROR },
    });
  }
}

const outcomeIs = (index: number, outcome: string) => {
  const path = `$.branches[${index}].outcome`;
  return Condition.and(Condition.isPresent(path), Condition.stringEquals(path, outcome));
};
