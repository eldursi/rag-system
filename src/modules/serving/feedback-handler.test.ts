// feedback-handler tests: validation + record + backend-failure mapping, with the fake feedback store.
import { describe, it, expect } from 'vitest';
import { handleFeedback } from './feedback-handler.js';
import { FakeFeedback } from '../../implementations/fake/fake-feedback.js';

describe('handleFeedback', () => {
  it('records a valid up-vote and returns 200', async () => {
    const feedback = new FakeFeedback();
    const res = await handleFeedback({ traceId: 't-1', verdict: 'up', sourceIp: '1.2.3.4' }, feedback);
    expect(res.status).toBe(200);
    expect(feedback.recorded).toHaveLength(1);
    expect(feedback.recorded[0]).toMatchObject({ traceId: 't-1', verdict: 'up', sourceIp: '1.2.3.4' });
    expect(typeof feedback.recorded[0].timestamp).toBe('string');
  });

  it('records a down-vote with a comment', async () => {
    const feedback = new FakeFeedback();
    const res = await handleFeedback({ traceId: 't-2', verdict: 'down', comment: 'wrong service' }, feedback);
    expect(res.status).toBe(200);
    expect(feedback.recorded[0]).toMatchObject({ verdict: 'down', comment: 'wrong service' });
  });

  it.each(['not-factually-correct', 'outdated', 'missing-source', 'other'] as const)(
    'records a down-vote with category %s',
    async (category) => {
      const feedback = new FakeFeedback();
      const res = await handleFeedback({ traceId: 't-3', verdict: 'down', category, comment: 'details' }, feedback);
      expect(res.status).toBe(200);
      expect(feedback.recorded[0]).toMatchObject({ verdict: 'down', category, comment: 'details' });
    },
  );

  it('records a down-vote without a category (the category is optional)', async () => {
    const feedback = new FakeFeedback();
    const res = await handleFeedback({ traceId: 't-4', verdict: 'down' }, feedback);
    expect(res.status).toBe(200);
    expect(feedback.recorded[0]).not.toHaveProperty('category');
  });

  it.each(['wrong', '', 'Outdated', 5, null])('400s the category %j, which is not one of the 4 keys', async (category) => {
    const feedback = new FakeFeedback();
    // @ts-expect-error - exercising runtime validation of a bad category
    const res = await handleFeedback({ traceId: 't', verdict: 'down', category }, feedback);
    expect(res.status).toBe(400);
    expect(feedback.recorded).toHaveLength(0);
  });

  it('400s a category on an up-vote, even a valid one', async () => {
    const feedback = new FakeFeedback();
    const res = await handleFeedback({ traceId: 't', verdict: 'up', category: 'outdated' }, feedback);
    expect(res.status).toBe(400);
    expect(feedback.recorded).toHaveLength(0);
  });

  it('400s a missing traceId', async () => {
    const res = await handleFeedback({ traceId: '', verdict: 'up' }, new FakeFeedback());
    expect(res.status).toBe(400);
  });

  it('400s an invalid verdict', async () => {
    // @ts-expect-error - exercising runtime validation of a bad verdict
    const res = await handleFeedback({ traceId: 't', verdict: 'meh' }, new FakeFeedback());
    expect(res.status).toBe(400);
  });

  it('400s an over-long comment', async () => {
    const res = await handleFeedback({ traceId: 't', verdict: 'up', comment: 'x'.repeat(2001) }, new FakeFeedback());
    expect(res.status).toBe(400);
  });

  it('400s an over-long traceId (DynamoDB partition-key cap) instead of failing the write as a 502', async () => {
    const res = await handleFeedback({ traceId: 'x'.repeat(257), verdict: 'up' }, new FakeFeedback());
    expect(res.status).toBe(400);
  });

  it('502s when the store is unavailable (never affects an answer)', async () => {
    const res = await handleFeedback({ traceId: 't', verdict: 'up' }, new FakeFeedback(/* fail */ true));
    expect(res.status).toBe(502);
  });
});
