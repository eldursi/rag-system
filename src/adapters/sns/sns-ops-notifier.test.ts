// SnsOpsNotifier against a stub client (zero AWS calls): 1 Publish with `source = feedback`; an SNS
// failure is a typed error that does not throw across the boundary (rule 4, ticket 71).
import { describe, expect, it } from 'vitest';
import { SnsOpsNotifier } from './sns-ops-notifier.js';
import type { AwsSendClient } from '../aws-send-client.js';

const TOPIC = 'arn:aws:sns:eu-west-1:111122223333:OpsAlerts';

describe('SnsOpsNotifier (stub client, no AWS calls)', () => {
  it('publishes the subject and body to the ops topic with source = feedback', async () => {
    const inputs: any[] = [];
    const client: AwsSendClient = { async send(command: any) { inputs.push(command.input); return {}; } };

    const r = await new SnsOpsNotifier(client, { topicArn: TOPIC }).publish({ subject: 'rag-system: 1 new thumbs-down report', body: 'B' });

    expect(r).toEqual({ ok: true, value: undefined });
    expect(inputs).toEqual([{
      TopicArn: TOPIC,
      Subject: 'rag-system: 1 new thumbs-down report',
      Message: 'B',
      MessageAttributes: { source: { DataType: 'String', StringValue: 'feedback' } },
    }]);
  });

  it('maps an SNS failure to a typed error', async () => {
    const client: AwsSendClient = { async send() { throw Object.assign(new Error('not authorized'), { name: 'AuthorizationErrorException' }); } };
    expect(await new SnsOpsNotifier(client, { topicArn: TOPIC }).publish({ subject: 's', body: 'b' }))
      .toEqual({ ok: false, error: { kind: 'notify/backend-unavailable', message: 'not authorized' } });
  });
});
