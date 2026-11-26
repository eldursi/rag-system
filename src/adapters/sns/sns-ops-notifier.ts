// SnsOpsNotifier: the production OpsNotifierPort (ticket 71). 1 Publish to the ops topic `OpsAlerts`
// with the message attribute `source = feedback`, so a later subscription (an SMS, a mail rule) can
// filter on it. AGENTS.md rules: 1 (eu-west-1 client), 3 (AWS types here), 4 (no throwing).
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { ok, err, type Result } from '../../core/result/result.js';
import { errorMessage, type FeedbackNotifyError } from '../../core/errors/errors.js';
import type { OpsMessage, OpsNotifierPort } from '../../modules/ports/feedback-notify-port.js';
import type { AwsSendClient } from '../aws-send-client.js';
import { AWS_REGION } from '../aws-client-config.js';

export const FEEDBACK_SOURCE_ATTRIBUTE = { name: 'source', value: 'feedback' } as const;

// SNS email subjects: ASCII, no line breaks, at most 100 characters (SNS Publish API).
const MAX_SUBJECT_CHARS = 100;

// 3 SDK attempts: a duplicate email after a retried Publish is acceptable, a lost one is the failure
// this feature exists to prevent.
export function makeSnsClient(): SNSClient {
  return new SNSClient({ region: AWS_REGION, maxAttempts: 3 });
}

export class SnsOpsNotifier implements OpsNotifierPort {
  constructor(private readonly client: AwsSendClient, private readonly config: { readonly topicArn: string }) {}

  async publish(message: OpsMessage): Promise<Result<void, FeedbackNotifyError>> {
    try {
      await this.client.send(new PublishCommand({
        TopicArn: this.config.topicArn,
        Subject: message.subject.replace(/[^\x20-\x7e]/g, '?').slice(0, MAX_SUBJECT_CHARS),
        Message: message.body,
        MessageAttributes: {
          [FEEDBACK_SOURCE_ATTRIBUTE.name]: { DataType: 'String', StringValue: FEEDBACK_SOURCE_ATTRIBUTE.value },
        },
      }));
      return ok(undefined);
    } catch (e) {
      return err({ kind: 'notify/backend-unavailable', message: errorMessage(e) });
    }
  }
}
