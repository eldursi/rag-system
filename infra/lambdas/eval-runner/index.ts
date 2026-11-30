// Scheduled evaluation runner (D-83): EventBridge invokes this on `evalSchedule`. It runs the evaluation
// set through the deployed /query API with the same runner module as the CLI
// (`eval/live-runner.mjs`), reads each audit record by traceId, and logs one `eval-run` line holding
// the exit code and the observations document. Score that document offline, optionally with the AgentCore judges (D-155),
// using `python3 eval/score.py --observations <file> [--judge agentcore]`.
//
// The evaluation set and pass marks are copied next to this bundle at synth time, so a change to either ships
// with the next deploy and is never compiled into code.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CloudWatchLogsClient, FilterLogEventsCommand } from '@aws-sdk/client-cloudwatch-logs';
import { cloudWatchAuditReader, runLiveEval, type EvalCase } from '../../../eval/live-runner.mjs';

const logs = new CloudWatchLogsClient({});

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`missing required env var: ${name}`);
  return value;
}

function bundled(file: string): unknown {
  return JSON.parse(readFileSync(join(process.env.LAMBDA_TASK_ROOT ?? '.', file), 'utf8'));
}

export async function handler(): Promise<{ exitCode: number }> {
  const baseUrl = required('RAG_BASE_URL').replace(/\/?$/, '/');
  const readAuditRecord = cloudWatchAuditReader(
    (params) => logs.send(new FilterLogEventsCommand(params)),
    required('AUDIT_LOG_GROUP'),
    { startTime: Date.now() - 60_000 },
  );
  const { cases } = bundled('evaluation_set.json') as { cases: EvalCase[] };
  const passMarks = bundled('pass_marks.json') as Record<string, unknown>;
  const { exitCode, observations } = await runLiveEval({ baseUrl, cases, passMarks, readAuditRecord });
  // Logged, not thrown: a failed invocation would read as a runner fault, and the result is data.
  console.log(JSON.stringify({ event: 'eval-run', exitCode, observations }));
  return { exitCode };
}
