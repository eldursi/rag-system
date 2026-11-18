// The copy for a request a proxy refused (D-89, wording D-91). Since D-91 the browser reaches the
// API through Backstage's own rag backend plugin by default, so the advice names access to the
// product, not a proxy route that most hosts no longer configure.
import { describe, expect, it } from 'vitest';
import { ragErrorMessage } from '../src/errors.js';

describe('ragErrorMessage: not_allowed', () => {
  const message = ragErrorMessage({ error: 'refused (HTTP 401)', kind: 'not_allowed' });

  it('asks the Backstage administrators to check access to Ask the docs', () => {
    expect(message).toContain('check access to Ask the docs');
    expect(message).not.toContain('proxy route');
  });

  it('gives no network, VPN or allowlist advice', () => {
    expect(message).not.toMatch(/VPN|office network|allowlist/i);
  });
});
