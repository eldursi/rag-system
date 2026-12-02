// A scope loops independently and keeps waits and the round limit visible in Step Functions.
import { describe, expect, it } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { DefinitionBody, StateMachine } from 'aws-cdk-lib/aws-stepfunctions';
import { buildScopeProcessor } from '../infra/constructs/scope-export-steps.js';
import { definitions, simulate, TaskFailure, type TaskCall } from './support/asl-simulator.js';
import { testApp } from './support/test-app.js';

const stack = new Stack(testApp(), 'ScopeProcessorTest');
new StateMachine(stack, 'Machine', { definitionBody: DefinitionBody.fromChainable(buildScopeProcessor(stack)) });
const definition = Object.values(definitions(Template.fromStack(stack)))[0]!;
const input = { source: 'gitlab', scope: 'group/project', functionArn: 'worker', owner: 'export#run', round: 0, maxRounds: 2, maxWait: 300 };
const run = (answer: (call: TaskCall) => unknown) => simulate(definition, answer, { input });

describe('resumable scope iteration', () => {
  it('calls again after more and ends with the scope outcome', () => {
    let calls = 0;
    const result = run(() => ({ Payload: ++calls === 1 ? { status: 'more', heldBack: 2, stale: 0 } : { status: 'done', outcome: 'complete', heldBack: 2, stale: 0 } }));
    expect(calls).toBe(2);
    expect(result.output).toMatchObject({ scope: 'group/project', outcome: 'complete', heldBack: 2, stale: 0 });
  });

  it('stops incomplete after the round cap', () => {
    const result = run(() => ({ Payload: { status: 'more', heldBack: 3, stale: 1 } }));
    expect(result.calls.filter((c) => c.state === 'ExportScope')).toHaveLength(2);
    expect(result.output).toMatchObject({ scope: 'group/project', outcome: 'incomplete', heldBack: 3, stale: 1 });
  });

  it('waits durably before resuming and refuses waits beyond the configured maximum', () => {
    let calls = 0;
    const result = run(() => ({ Payload: ++calls === 1 ? { status: 'wait', waitSeconds: 100, heldBack: 1, stale: 0 } : { status: 'done', outcome: 'complete', heldBack: 1, stale: 0 } }));
    expect(result.visited).toContain('WaitForSource');
    expect(result.output).toMatchObject({ outcome: 'complete' });
    expect(run(() => ({ Payload: { status: 'wait', waitSeconds: 301, heldBack: 1, stale: 0 } })).output).toMatchObject({ outcome: 'incomplete', heldBack: 1, stale: 0 });
  });

  it('marks a timed-out worker killed and rejects malformed worker responses', () => {
    const killed = run(() => { throw new TaskFailure('States.Timeout'); });
    expect(killed.output).toMatchObject({ scope: 'group/project', outcome: 'killed' });
    expect(run(() => ({ Payload: { status: 'surprise' } })).status).toBe('FAILED');
    expect(run(() => ({ Payload: { status: 'done', outcome: 'complete' } })).status).toBe('FAILED');
    expect(run(() => ({ Payload: { status: 'done', outcome: 'complete', heldBack: 0.5, stale: 0 } })).status).toBe('FAILED');
  });
});
