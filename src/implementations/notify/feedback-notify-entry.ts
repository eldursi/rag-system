// Lambda entry point of FeedbackNotifyFn: the FeedbackTable stream -> at most 1 email to the ops
// topic per batch. Its own wiring file (AGENTS.md rule 3): it does not import compose.ts and
// does not read the query Lambda env contract.
//
// A failed counter write or publish throws here, at the Lambda boundary: the event source mapping
// then retries the batch (2 retries, then the failure destination) and FeedbackNotifyErrorsAlarm fires.
import { makeDynamoDocumentClient } from '../dynamo/client.js';
import { DynamoNotifyCap } from '../dynamo/dynamo-notify-cap.js';
import { makeSnsClient, SnsOpsNotifier } from '../sns/sns-ops-notifier.js';
import { toFeedbackChanges, type DynamoStreamEvent } from './feedback-stream.js';
import { notifyThumbsDown } from '../../modules/serving/feedback-notify.js';
import { DEFAULT_FEEDBACK_NOTIFY_DAILY_MAX } from '../../../contracts/runtime-constants.js';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`missing required env var: ${name}`);
  return value;
}

function dailyMax(): number {
  const raw = process.env.FEEDBACK_NOTIFY_DAILY_MAX;
  if (raw === undefined || raw === '') return DEFAULT_FEEDBACK_NOTIFY_DAILY_MAX;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error('FEEDBACK_NOTIFY_DAILY_MAX must be a whole number of 0 or more');
  return n;
}

const deps = {
  cap: new DynamoNotifyCap(makeDynamoDocumentClient(), { tableName: required('SYSTEM_STATE_TABLE_NAME') }),
  notifier: new SnsOpsNotifier(makeSnsClient(), { topicArn: required('OPS_TOPIC_ARN') }),
  tableName: required('FEEDBACK_TABLE_NAME'),
  dailyMax: dailyMax(),
};

export const handler = async (event: DynamoStreamEvent): Promise<void> => {
  const outcome = await notifyThumbsDown(toFeedbackChanges(event), deps);
  if (!outcome.ok) throw new Error(`${outcome.error.kind}: ${outcome.error.message}`);
  // Counts only: no traceId, comment or IP in the function log.
  console.log(JSON.stringify({ event: 'feedback-notify', ...outcome.value }));
};
