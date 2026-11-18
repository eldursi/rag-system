// Tests the request-deadline client wrapper: every AWS SDK call gets the request's abort signal,
// so the query Lambda stops paid work before its hard timeout (D-33).
import { describe, expect, it } from 'vitest';
import { deadlineAwareClient } from './request-deadline.js';
import { withRequestDeadline } from '../modules/serving/request-deadline.js';

describe('request deadline AWS client', () => {
  it('passes the active request abort signal to the SDK call', async () => {
    const controller = new AbortController();
    let received: AbortSignal | undefined;
    const client = deadlineAwareClient({
      async send(_command, options) {
        received = options?.abortSignal;
        return undefined;
      },
    });

    await withRequestDeadline(controller.signal, () => client.send({ operation: 'retrieve' }));

    expect(received).toBe(controller.signal);
  });
});
