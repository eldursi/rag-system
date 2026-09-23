// Request-scoped cancellation for AWS SDK calls. The domain ports deliberately stay free of
// transport concerns; this decorator lets one Lambda request cancel every DynamoDB, Bedrock and
// CloudWatch operation it starts without threading AbortSignal through the domain.
//
// The ambient store itself lives in `src/modules/serving/request-deadline.ts` - the serving module
// owns the deadline, and an adapter importing a module is the allowed direction. Only the
// AWS-client decoration belongs here.
import type { AwsSendClient } from './aws-send-client.js';
import { currentRequestAbortSignal } from '../modules/serving/request-deadline.js';

/** Decorates an AWS SDK client so every send inherits the active request's cancellation signal. */
export function deadlineAwareClient(client: AwsSendClient): AwsSendClient {
  return {
    send(command: unknown, options) {
      const abortSignal = options?.abortSignal ?? currentRequestAbortSignal();
      return client.send(command, abortSignal ? { abortSignal } : undefined);
    },
  };
}
