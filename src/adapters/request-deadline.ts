// Request-scoped cancellation for AWS SDK calls. The domain ports deliberately stay free of
// transport concerns; this adapter-bound context lets one Lambda request cancel every DynamoDB,
// Bedrock and CloudWatch operation it starts without threading AbortSignal through the domain.
import { AsyncLocalStorage } from 'node:async_hooks';
import type { AwsSendClient } from './aws-send-client.js';

const requestAbortSignals = new AsyncLocalStorage<AbortSignal>();

/** Runs only the answer-producing work under a request deadline. Audit writes run outside it. */
export function withRequestDeadline<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  return requestAbortSignals.run(signal, work);
}

/** Decorates an AWS SDK client so every send inherits the active request's cancellation signal. */
export function deadlineAwareClient(client: AwsSendClient): AwsSendClient {
  return {
    send(command: unknown, options) {
      const abortSignal = options?.abortSignal ?? requestAbortSignals.getStore();
      return client.send(command, abortSignal ? { abortSignal } : undefined);
    },
  };
}
