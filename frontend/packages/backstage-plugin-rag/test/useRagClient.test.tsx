// Where the browser sends its requests. Default: the rag backend plugin, found through
// `discoveryApi.getBaseUrl('rag')`, so `/api/rag/query` and `/api/rag/feedback` carry the Backstage
// sign-in through `fetchApi`. Fallback: `rag.transport: proxy` uses the Backstage proxy at
// `/api/proxy/rag`. The frontend never reads `rag.apiBaseUrl` (backend-only config now).
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/query-response.json' with { type: 'json' };
import { DISCOVERY_ORIGIN, json, setUpBackstage } from './backstage-fakes.js';
import { useRagClient } from '../src/hooks/useRagClient.js';

vi.mock('@backstage/core-plugin-api', async (importOriginal) => {
  const { fakeUseApi } = await import('./backstage-fakes.js');
  return { ...(await importOriginal<object>()), useApi: fakeUseApi };
});

const respond = () => json(200, fixture);

describe('useRagClient', () => {
  it('sends /query and /feedback to the rag backend plugin through fetchApi by default', async () => {
    const { calls } = setUpBackstage({ respond });
    const client = renderHook(() => useRagClient()).result.current;

    await client.query('how do I roll back?');
    await client.submitFeedback({ traceId: 'trace-fixture-1', verdict: 'up' });

    expect(calls.map((c) => c.url)).toEqual([
      `${DISCOVERY_ORIGIN}/api/rag/query`,
      `${DISCOVERY_ORIGIN}/api/rag/feedback`,
    ]);
  });

  it('treats an explicit rag.transport: backend like the default', async () => {
    const { calls } = setUpBackstage({ respond, transport: 'backend' });
    await renderHook(() => useRagClient()).result.current.query('q');
    expect(calls[0]?.url).toBe(`${DISCOVERY_ORIGIN}/api/rag/query`);
  });

  it('uses the Backstage proxy at /api/proxy/rag when rag.transport is proxy', async () => {
    const { calls } = setUpBackstage({ respond, transport: 'proxy' });
    const client = renderHook(() => useRagClient()).result.current;

    await client.query('q');
    await client.submitFeedback({ traceId: 't', verdict: 'down', comment: 'wrong' });

    expect(calls.map((c) => c.url)).toEqual([
      `${DISCOVERY_ORIGIN}/api/proxy/rag/query`,
      `${DISCOVERY_ORIGIN}/api/proxy/rag/feedback`,
    ]);
  });
});
