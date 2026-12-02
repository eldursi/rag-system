// One scope's bounded, resumable export loop: the item processor of ExportSource's Distributed Map, so each scope
// runs as its own Standard child execution. The parent supplies the source settings and the export deadline.
// Every round first checks the deadline (spec 9.7): past it, the child calls no worker and ends `incomplete`,
// so the parent ends before its timeout and can release or hand over the lock (D-258).
import { Choice, Condition, CustomState, Fail, JsonPath, Pass, Wait, WaitTime, type IChainable } from 'aws-cdk-lib/aws-stepfunctions';
import { Duration } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import { EXPORTER_BUSY_RETRY, SYNC_TIMING } from './sync-timing.js';

export function buildScopeProcessor(scope: Construct): IChainable {
  const complete = new Pass(scope, 'ScopeComplete', {
    parameters: { 'scope.$': '$.scope', 'outcome.$': '$.worker.out.outcome',
      'heldBack.$': '$.worker.out.heldBack', 'stale.$': '$.worker.out.stale' },
  });
  const incomplete = new Pass(scope, 'ScopeIncomplete', { parameters: { 'scope.$': '$.scope', outcome: 'incomplete',
    'heldBack.$': '$.worker.out.heldBack', 'stale.$': '$.worker.out.stale' } });
  const killed = new Pass(scope, 'ScopeKilled', { parameters: { 'scope.$': '$.scope', outcome: 'killed' } });
  const invalid = new Fail(scope, 'InvalidScopeResult', { error: 'InvalidScopeResult' });

  const worker = new CustomState(scope, 'ExportScope', { stateJson: {
    Type: 'Task', Resource: 'arn:aws:states:::lambda:invoke',
    Parameters: { 'FunctionName.$': '$.functionArn', Payload: {
      'source.$': '$.source', 'scope.$': '$.scope', 'owner.$': '$.owner',
    } },
    TimeoutSeconds: SYNC_TIMING.exportBatchTaskTimeout.toSeconds(),
    ResultSelector: { 'out.$': '$.Payload' }, ResultPath: '$.worker',
  } });
  worker.addRetry(EXPORTER_BUSY_RETRY);
  worker.addCatch(killed, { errors: ['Sandbox.Timedout', 'Lambda.Unknown', 'States.Timeout'], resultPath: JsonPath.DISCARD });

  const pastDeadline = new Pass(scope, 'ScopePastDeadline', { parameters: {
    'scope.$': '$.scope', outcome: 'incomplete', heldBack: 0, stale: 0,
  } });
  const checkDeadline = new CustomState(scope, 'CheckDeadline', { stateJson: {
    Type: 'Pass', QueryLanguage: 'JSONata',
    Output: "{% $merge([$states.input, { 'pastDeadline': $toMillis($now()) >= $toMillis($states.input.deadline) }]) %}",
  } });
  checkDeadline.next(new Choice(scope, 'PastDeadline?')
    .when(Condition.and(Condition.isPresent('$.pastDeadline'), Condition.booleanEquals('$.pastDeadline', true)), pastDeadline)
    .otherwise(worker));

  const wait = new Wait(scope, 'WaitForSource', { time: WaitTime.secondsPath('$.worker.out.waitSeconds') });
  wait.next(checkDeadline);
  const resume = new Choice(scope, 'WaitOrContinue')
    .when(Condition.and(
      Condition.isPresent('$.worker.out.status'), Condition.stringEquals('$.worker.out.status', 'wait'),
      Condition.isPresent('$.worker.out.waitSeconds'), Condition.numberGreaterThan('$.worker.out.waitSeconds', 0),
      Condition.numberLessThanEqualsJsonPath('$.worker.out.waitSeconds', '$.maxWait'),
    ), wait)
    .when(Condition.and(Condition.isPresent('$.worker.out.status'), Condition.stringEquals('$.worker.out.status', 'wait')), incomplete)
    .otherwise(checkDeadline);
  const roundLimit = new Choice(scope, 'ScopeRoundLimit')
    .when(Condition.and(Condition.isPresent('$.round'), Condition.isPresent('$.maxRounds'),
      Condition.numberGreaterThanEqualsJsonPath('$.round', '$.maxRounds')), incomplete)
    .otherwise(resume);
  const increment = new CustomState(scope, 'IncrementScopeRound', { stateJson: {
    Type: 'Pass', QueryLanguage: 'JSONata', Output: '{% $merge([$states.input, {"round": $states.input.round + 1}]) %}',
  } });
  increment.next(roundLimit);
  const outcome = new Choice(scope, 'ScopeResult')
    .when(Condition.and(Condition.isPresent('$.worker.out.status'), Condition.stringEquals('$.worker.out.status', 'done'),
      Condition.isPresent('$.worker.out.outcome'), Condition.or(
        Condition.stringEquals('$.worker.out.outcome', 'complete'), Condition.stringEquals('$.worker.out.outcome', 'incomplete'),
      )), complete)
    .when(Condition.and(Condition.isPresent('$.worker.out.status'), Condition.or(
      Condition.stringEquals('$.worker.out.status', 'more'), Condition.stringEquals('$.worker.out.status', 'wait'),
    )), increment)
    .otherwise(invalid);
  // JSONPath has no integer test, so a JSONata Pass checks that both counts are whole numbers >= 0.
  const checkCounts = new CustomState(scope, 'CheckScopeCounts', { stateJson: {
    Type: 'Pass', QueryLanguage: 'JSONata',
    Output: `{% (
      $isCount := function($v) { $type($v) = 'number' and $v >= 0 and $v = $floor($v) };
      $merge([$states.input, { 'countsOk': $isCount($states.input.worker.out.heldBack) and $isCount($states.input.worker.out.stale) }])
    ) %}`,
  } });
  const validCounts = new Choice(scope, 'ValidScopeCounts')
    .when(Condition.and(Condition.isPresent('$.countsOk'), Condition.booleanEquals('$.countsOk', true)), outcome)
    .otherwise(invalid);
  checkCounts.next(validCounts);
  // `busy`: another live call holds this scope's claim (a retried invoke). Wait, then try again as 1 round.
  const waitBusy = new Wait(scope, 'WaitScopeBusy', { time: WaitTime.duration(Duration.seconds(60)) });
  waitBusy.next(increment);
  worker.next(new Choice(scope, 'ScopeBusy?')
    .when(Condition.and(Condition.isPresent('$.worker.out.status'), Condition.stringEquals('$.worker.out.status', 'busy')), waitBusy)
    .otherwise(checkCounts));
  return checkDeadline;
}
