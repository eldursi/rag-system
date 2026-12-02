// Unit tests for the ASL simulator (tests/support/asl-simulator.ts), 1 group per operator.
// The simulator is the evidence for every sync machine path, so each
// rule it applies is pinned here against a hand-written definition, not a synthesized one.
import { createHash } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { simulate, TaskFailure, type AslDefinition, type TaskCall } from './support/asl-simulator.js';

const ok = (): unknown => ({});

describe('asl-simulator: Task, Parameters, ResultSelector, ResultPath', () => {
  const def: AslDefinition = {
    StartAt: 'Call',
    States: {
      Call: {
        Type: 'Task',
        Resource: 'arn:aws:lambda:eu-west-1:1:function:f',
        Parameters: {
          action: 'acquire',
          'owner.$': "States.Format('import#{}', $$.Execution.Name)",
          'first.$': '$.list[0]',
          nested: { 'started.$': '$$.Execution.StartTime' },
        },
        ResultSelector: { 'id.$': '$.Job.Id', fixed: 1 },
        ResultPath: '$.result',
        End: true,
      },
    },
  };

  it('evaluates Parameters with $, $$, an array index and States.Format', () => {
    const calls: TaskCall[] = [];
    simulate(def, (c) => { calls.push(c); return { Job: { Id: 'j-1' } }; }, { input: { list: ['a', 'b'] } });
    expect(calls[0]!.input).toEqual({
      action: 'acquire', owner: 'import#exec-1', first: 'a', nested: { started: '2026-11-19T03:00:04.123Z' },
    });
  });

  it('evaluates States.Hash over a nested States.Format as a SHA-256 hex string', () => {
    const hashed: AslDefinition = {
      StartAt: 'Call',
      States: {
        Call: {
          Type: 'Task', Resource: 'arn:aws:lambda:eu-west-1:1:function:f', End: true,
          Parameters: { 'token.$': "States.Hash(States.Format('index#{}-source', $$.Execution.Name), 'SHA-256')" },
        },
      },
    };
    const calls: TaskCall[] = [];
    simulate(hashed, (c) => { calls.push(c); return {}; });
    expect(calls[0]!.input).toEqual({ token: createHash('sha256').update('index#exec-1-source').digest('hex') });
  });

  it('evaluates States.JsonToString and States.StringToJson (the completion record, ADR-0022)', () => {
    const def: AslDefinition = {
      StartAt: 'Call',
      States: {
        Call: {
          Type: 'Task', Resource: 'arn:aws:lambda:eu-west-1:1:function:f', End: true,
          Parameters: { 'body.$': 'States.JsonToString($.record)' },
          ResultSelector: { 'parsed.$': 'States.StringToJson($.Body)' },
        },
      },
    };
    const calls: TaskCall[] = [];
    const run = simulate(def, (c) => { calls.push(c); return { Body: '{"a":[1]}' }; }, { input: { record: { b: 'x' } } });
    expect(calls[0]!.input).toEqual({ body: '{"b":"x"}' });
    expect(run.output).toEqual({ parsed: { a: [1] } });
  });

  it('reads [*] in a ResultSelector, applies OutputPath, and evaluates States.ArrayContains (ADR-0022)', () => {
    const def: AslDefinition = {
      StartAt: 'Map',
      States: {
        Map: {
          Type: 'Map', ItemsPath: '$.items', ResultSelector: { 'outcomes.$': '$[*].outcome' }, ResultPath: '$.result', Next: 'Check',
          ItemProcessor: { StartAt: 'Item', States: { Item: { Type: 'Pass', Parameters: { 'outcome.$': '$.o', drop: 1 }, OutputPath: '$', End: true } } },
        },
        Check: { Type: 'Pass', Parameters: { 'failed.$': "States.ArrayContains($.result.outcomes, 'failed')" }, OutputPath: '$.failed', End: true },
      },
    };
    expect(simulate(def, () => ({}), { input: { items: [{ o: 'ok' }, { o: 'failed' }] } }).output).toBe(true);
    expect(simulate(def, () => ({}), { input: { items: [{ o: 'ok' }] } }).output).toBe(false);
  });

  it('compares 2 paths with StringEqualsPath (ADR-0022, FindOwnJob)', () => {
    const def: AslDefinition = {
      StartAt: 'Same?',
      States: {
        'Same?': { Type: 'Choice', Choices: [{ Variable: '$.a', StringEqualsPath: '$.b', Next: 'Yes' }], Default: 'No' },
        Yes: { Type: 'Succeed' }, No: { Type: 'Fail', Error: 'No' },
      },
    };
    expect(simulate(def, () => ({}), { input: { a: 'x', b: 'x' } }).status).toBe('SUCCEEDED');
    expect(simulate(def, () => ({}), { input: { a: 'x', b: 'y' } }).status).toBe('FAILED');
  });

  it('applies ResultSelector to the raw result, then ResultPath onto the state input', () => {
    const run = simulate(def, () => ({ Job: { Id: 'j-1' } }), { input: { list: ['a'] } });
    expect(run.status).toBe('SUCCEEDED');
    expect(run.output).toEqual({ list: ['a'], result: { id: 'j-1', fixed: 1 } });
  });

  it('fails with States.Runtime when a Parameters path is missing, past every Catch', () => {
    const withCatch: AslDefinition = structuredClone(def);
    withCatch.States.Call!.Catch = [{ ErrorEquals: ['States.ALL'], Next: 'Caught' }];
    withCatch.States.Caught = { Type: 'Succeed' };
    const run = simulate(withCatch, ok, { input: {} });
    expect(run).toMatchObject({ status: 'FAILED', error: 'States.Runtime' });
    expect(run.visited).not.toContain('Caught');
  });
});

describe('asl-simulator: Choice', () => {
  const def: AslDefinition = {
    StartAt: 'Pick',
    States: {
      Pick: {
        Type: 'Choice',
        Choices: [
          { And: [{ Variable: '$.items[0]', IsPresent: true }, { Variable: '$.items[0].ok', BooleanEquals: true }], Next: 'Yes' },
          { Or: [{ Variable: '$.kind', StringEquals: 'a' }, { Variable: '$.n', NumericEquals: 0 }], Next: 'Maybe' },
        ],
        Default: 'No',
      },
      Yes: { Type: 'Succeed' }, Maybe: { Type: 'Succeed' }, No: { Type: 'Fail', Error: 'NoMatch' },
    },
  };

  it('follows the first matching rule; IsPresent guards an indexed path', () => {
    expect(simulate(def, ok, { input: { items: [{ ok: true }] } }).end.state).toBe('Yes');
    expect(simulate(def, ok, { input: { items: [], kind: 'a' } }).end.state).toBe('Maybe');
  });

  it('takes Default when no rule matches, and a Fail state ends the run with its Error', () => {
    const run = simulate(def, ok, { input: { items: [], kind: 'b', n: 1 } });
    expect(run).toMatchObject({ status: 'FAILED', error: 'NoMatch', end: { state: 'No', type: 'Fail' } });
  });

  it('fails with States.Runtime when a comparison reads a missing path (no IsPresent guard)', () => {
    const run = simulate(def, ok, { input: { items: [] } });
    expect(run).toMatchObject({ status: 'FAILED', error: 'States.Runtime' });
  });
});

describe('asl-simulator: Retry and Catch (throttle errors)', () => {
  const def: AslDefinition = {
    StartAt: 'Call',
    States: {
      Call: {
        Type: 'Task',
        Resource: 'arn:aws:lambda:eu-west-1:1:function:f',
        Retry: [
          { ErrorEquals: ['Lambda.TooManyRequestsException'], MaxAttempts: 6 },
          { ErrorEquals: ['States.TaskFailed'], MaxAttempts: 2 },
        ],
        Catch: [
          { ErrorEquals: ['Lambda.TooManyRequestsException'], Next: 'Skipped', ResultPath: null },
          { ErrorEquals: ['States.ALL'], Next: 'Failed', ResultPath: '$.error' },
        ],
        End: true,
      },
      Skipped: { Type: 'Pass', Result: 'skipped', End: true },
      Failed: { Type: 'Pass', End: true },
    },
  };
  const failing = (error: string, times = Infinity) => ({ attempt }: TaskCall) => {
    if (attempt < times) throw new TaskFailure(error);
    return 'done';
  };

  it('retries a throttle up to MaxAttempts, then takes the first matching Catch', () => {
    const run = simulate(def, failing('Lambda.TooManyRequestsException'));
    expect(run.calls.length).toBe(7); // 1 call plus 6 retries
    expect(run.end.state).toBe('Skipped');
  });

  it('succeeds when the error clears inside the retrier', () => {
    const run = simulate(def, failing('Lambda.TooManyRequestsException', 3));
    expect(run.calls.length).toBe(4);
    expect(run.output).toBe('done');
  });

  it('States.TaskFailed matches any error but States.Timeout; States.ALL matches both', () => {
    const other = simulate(def, failing('Lambda.Unknown'));
    expect(other.calls.length).toBe(3);
    expect(other.output).toEqual({ error: { Error: 'Lambda.Unknown', Cause: 'simulated' } });
    const timeout = simulate(def, failing('States.Timeout'));
    expect(timeout.calls.length).toBe(1);
    expect(timeout.end.state).toBe('Failed');
  });

  it('an uncaught error fails the run with that error', () => {
    const bare: AslDefinition = { StartAt: 'T', States: { T: { Type: 'Task', Resource: 'x', End: true } } };
    expect(simulate(bare, failing('Boom'))).toMatchObject({ status: 'FAILED', error: 'Boom' });
  });
});

describe('asl-simulator: inline Map', () => {
  const def: AslDefinition = {
    StartAt: 'Each',
    States: {
      Each: {
        Type: 'Map',
        ItemsPath: '$.batches',
        MaxConcurrency: 1,
        ItemSelector: { 'owner.$': '$.owner', 'index.$': '$$.Map.Item.Index', 'scopes.$': '$$.Map.Item.Value.scopes' },
        ItemProcessor: {
          ProcessorConfig: { Mode: 'INLINE' },
          StartAt: 'One',
          States: { One: { Type: 'Task', Resource: 'x', End: true } },
        },
        ResultPath: '$.batches',
        Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Release', ResultPath: '$.error' }],
        Next: 'Done',
      },
      Done: { Type: 'Succeed' },
      Release: { Type: 'Pass', End: true },
    },
  };
  const input = { owner: 'o', batches: [1, 2, 3, 4, 5].map((n) => ({ scopes: [`s${n}`] })) };

  it('runs the items in order with ItemSelector, and replaces ResultPath with the results', () => {
    const run = simulate(def, ({ input: i }) => ({ done: (i as { index: number }).index }), { input });
    expect(run.calls.map((c) => c.input)).toEqual(
      input.batches.map((b, index) => ({ owner: 'o', index, scopes: b.scopes })),
    );
    expect(run.output).toEqual({ owner: 'o', batches: [0, 1, 2, 3, 4].map((done) => ({ done })) });
  });

  it('a failed item fails the Map: no later item starts and the Map Catch runs', () => {
    const run = simulate(def, ({ input: i }) => {
      if ((i as { index: number }).index === 2) throw new TaskFailure('States.Timeout');
      return {};
    }, { input });
    expect(run.calls.length).toBe(3);
    expect(run.end.state).toBe('Release');
    expect((run.output as { error: { Error: string } }).error.Error).toBe('States.Timeout');
  });
});

describe('asl-simulator: Parallel', () => {
  const branch = (n: string): AslDefinition => ({
    StartAt: `Work-${n}`,
    States: { [`Work-${n}`]: { Type: 'Task', Resource: 'x', Next: `Done-${n}` }, [`Done-${n}`]: { Type: 'Pass', Parameters: { source: n }, End: true } },
  });
  const def: AslDefinition = {
    StartAt: 'Both',
    States: {
      Both: {
        Type: 'Parallel',
        Branches: [branch('a'), branch('b')],
        ResultPath: '$.outcomes',
        Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Aborted', ResultPath: '$.error' }],
        Next: 'End',
      },
      End: { Type: 'Succeed' },
      Aborted: { Type: 'Fail', Error: 'Aborted' },
    },
  };

  it('runs every branch and collects the outputs in branch order', () => {
    const run = simulate(def, ok);
    expect(run.visited).toEqual(['Both', 'Work-a', 'Done-a', 'Work-b', 'Done-b', 'End']);
    expect(run.output).toEqual({ outcomes: [{ source: 'a' }, { source: 'b' }] });
  });

  it('an uncaught branch error fails the Parallel and takes its Catch', () => {
    const run = simulate(def, ({ state }) => {
      if (state === 'Work-a') throw new TaskFailure('Lambda.Unknown');
      return {};
    });
    expect(run).toMatchObject({ status: 'FAILED', error: 'Aborted', end: { state: 'Aborted' } });
  });
});

describe('asl-simulator: JSONata states (QueryLanguage per state)', () => {
  const def: AslDefinition = {
    StartAt: 'Put',
    States: {
      Put: {
        Type: 'Task', QueryLanguage: 'JSONata', Resource: 'arn:aws:states:::dynamodb:putItem',
        Arguments: {
          owner: "{% 'import#' & $states.context.Execution.Name %}",
          later: "{% $fromMillis($toMillis($now()) + 3600000, '[Y0001]-[M01]-[D01]T[H01]:[m01]:[s01]Z') %}",
          missing: '{% $states.input.nothing %}',
        },
        Output: '{% $merge([$states.input, {"got": $states.result.ok}]) %}',
        Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Caught', Output: '{% $merge([$states.input, {"error": $states.errorOutput}]) %}' }],
        Next: 'Sum',
      },
      Sum: { Type: 'Pass', QueryLanguage: 'JSONata', Output: '{% {"total": $sum($states.input.list.n), "got": $states.input.got} %}', End: true },
      Caught: { Type: 'Pass', End: true },
    },
  };

  it('evaluates Arguments with $states.context and a fixed $now(); drops an undefined field; Output reads $states.result', () => {
    const calls: TaskCall[] = [];
    const run = simulate(def, (c) => { calls.push(c); return { ok: 7 }; }, { input: { list: [{ n: 2 }, { n: 3 }] } });
    expect(calls[0]!.input).toEqual({ owner: 'import#exec-1', later: '2026-11-19T04:40:00Z' });
    expect(run.output).toEqual({ total: 5, got: 7 });
  });

  it('a Catch Output reads $states.input and $states.errorOutput', () => {
    const run = simulate(def, () => { throw new TaskFailure('DynamoDB.ConditionalCheckFailedException'); }, { input: { source: 'gitlab' } });
    expect(run.end.state).toBe('Caught');
    expect(run.output).toEqual({ source: 'gitlab', error: { Error: 'DynamoDB.ConditionalCheckFailedException', Cause: 'simulated' } });
  });

  it('an expression that fails raises States.QueryEvaluationError', () => {
    const bad: AslDefinition = { StartAt: 'P', States: { P: { Type: 'Pass', QueryLanguage: 'JSONata', Output: '{% $sum("x") %}', End: true } } };
    expect(simulate(bad, ok)).toMatchObject({ status: 'FAILED', error: 'States.QueryEvaluationError' });
  });
});

describe('JSONata workflow fields used by D-265', () => {
  it('inherits query language and evaluates Choice assignments, Map output and terminal output', () => {
    const def = { QueryLanguage: 'JSONata', StartAt: 'Select', States: {
      Select: { Type: 'Choice', Choices: [{ Condition: '{% $states.input.source = "gitlab" %}',
        Assign: { config: { items: ['a', 'b'] } }, Next: 'Prepare' }], Default: 'Fail' },
      Prepare: { Type: 'Pass', Output: '{% $config %}', Next: 'Map' },
      Map: { Type: 'Map', Items: '{% $states.input.items %}', ItemSelector: { item: '{% $states.context.Map.Item.Value %}' },
        ItemProcessor: { StartAt: 'Return', States: { Return: { Type: 'Succeed', Output: '{% $states.input.item %}' } } },
        Output: '{% {"items": $states.result} %}', Next: 'Done' },
      Done: { Type: 'Succeed', Output: '{% $count($states.input.items) %}' },
      Fail: { Type: 'Fail' },
    } };
    expect(simulate(def, ok, { input: { source: 'gitlab' } }).output).toBe(2);
  });

  it('makes a Catch assignment available without changing the preserved input', () => {
    const def = { QueryLanguage: 'JSONata', StartAt: 'Call', States: {
      Call: { Type: 'Task', Resource: 'example', Catch: [{ ErrorEquals: ['States.ALL'], Next: 'Done',
        Assign: { error: '{% $states.errorOutput.Error %}' }, Output: '{% $states.input %}' }] },
      Done: { Type: 'Succeed', Output: '{% {"error": $error, "source": $states.input.source} %}' },
    } };
    expect(simulate(def, () => { throw new TaskFailure('Denied'); }, { input: { source: 'gitlab' } }).output)
      .toEqual({ error: 'Denied', source: 'gitlab' });
  });
});

// AWS, "Passing data between states with variables" (workflow-variables.html), "Variable scope": Map and
// Parallel iterations read outer variables and keep their own; a Distributed Map cannot reference outer variables.
// AWS, "Choice workflow state" (state-choice.html), "Using Assign with Choice states": a matched rule's
// Assign only; the top-level Assign only when no rule matches and the Default is taken.
describe('asl-simulator: variable scope and Choice Assign (AWS rules)', () => {
  const mapOf = (mode: 'INLINE' | 'DISTRIBUTED') => ({ QueryLanguage: 'JSONata', StartAt: 'Set', States: {
    Set: { Type: 'Pass', Assign: { outer: 'o' }, Next: 'Each' },
    Each: { Type: 'Map', Items: '{% [1] %}',
      ItemProcessor: { ProcessorConfig: { Mode: mode }, StartAt: 'Read', States: {
        Read: { Type: 'Pass', Assign: { inner: 'i' }, Next: 'Back' },
        Back: { Type: 'Succeed', Output: '{% {"outer": $outer, "inner": $inner} %}' },
      } },
      Output: '{% $states.result[0] %}', Next: 'After' },
    After: { Type: 'Succeed', Output: '{% {"map": $states.input, "innerVisible": $exists($inner)} %}' },
  } });

  it('an inline Map iteration reads outer variables; its own variables stay inside', () => {
    expect(simulate(mapOf('INLINE'), ok).output).toEqual({ map: { outer: 'o', inner: 'i' }, innerVisible: false });
  });

  it('a Distributed Map child cannot read outer variables', () => {
    expect(simulate(mapOf('DISTRIBUTED'), ok).output).toEqual({ map: { inner: 'i' }, innerVisible: false });
  });

  const choice = { QueryLanguage: 'JSONata', StartAt: 'Pick', States: {
    Pick: { Type: 'Choice', Assign: { picked: 'default', top: true },
      Choices: [{ Condition: '{% $states.input.n > 1 %}', Assign: { picked: 'rule' }, Next: 'Done' }], Default: 'Done' },
    Done: { Type: 'Succeed', Output: '{% {"picked": $picked, "top": $exists($top)} %}' },
  } };

  it('a matched rule applies only its own Assign', () => {
    expect(simulate(choice, ok, { input: { n: 2 } }).output).toEqual({ picked: 'rule', top: false });
  });

  it('the top-level Assign applies only when the Default is taken', () => {
    expect(simulate(choice, ok, { input: { n: 0 } }).output).toEqual({ picked: 'default', top: true });
  });
});
