// Reads the secret-header mode's secret (ADR-0020) through the AWS Parameters and Secrets
// Lambda Extension, with a fake fetch: zero AWS.
import { describe, it, expect, vi } from 'vitest';
import { extensionSecret } from './extension-secret.js';

const ARN = 'arn:aws:secretsmanager:eu-west-1:111122223333:secret:RagProxySecret-abc';
const ENV = { AWS_SESSION_TOKEN: 'session-token', PARAMETERS_SECRETS_EXTENSION_HTTP_PORT: '2773' };

function reply(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

describe('extensionSecret', () => {
  it('asks the extension for the secret with the session token, once per cold start', async () => {
    const fetchFn = reply(200, { SecretString: 'the-value' });
    const read = extensionSecret(ARN, ENV, fetchFn);
    expect(await read()).toBe('the-value');
    expect(await read()).toBe('the-value');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`http://localhost:2773/secretsmanager/get?secretId=${encodeURIComponent(ARN)}`);
    expect(init.headers).toEqual({ 'X-Aws-Parameters-Secrets-Token': 'session-token' });
  });

  it('refuses the request on an empty secret and on an extension error, and retries the next time', async () => {
    const empty = extensionSecret(ARN, ENV, reply(200, { SecretString: '' }));
    await expect(empty()).rejects.toThrow(/empty/);

    const fetchFn = vi.fn()
      .mockResolvedValueOnce(new Response('{"message":"not ready"}', { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ SecretString: 'v2' }), { status: 200 }));
    const read = extensionSecret(ARN, ENV, fetchFn);
    await expect(read()).rejects.toThrow(/400/);
    expect(await read()).toBe('v2');
  });
});
