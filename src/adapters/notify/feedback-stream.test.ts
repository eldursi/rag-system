// The stream reader (ticket 71): raw AttributeValue images become FeedbackChange values.
import { describe, expect, it } from 'vitest';
import { toFeedbackChanges } from './feedback-stream.js';

describe('toFeedbackChanges', () => {
  it('reads the key, both verdicts and the optional fields', () => {
    const changes = toFeedbackChanges({
      Records: [
        {
          eventName: 'MODIFY',
          dynamodb: {
            Keys: { pk: { S: 't-1' } },
            OldImage: { pk: { S: 't-1' }, verdict: { S: 'up' } },
            NewImage: {
              pk: { S: 't-1' }, verdict: { S: 'down' }, timestamp: { S: '2026-11-26T10:00:00Z' },
              category: { S: 'outdated' }, comment: { S: 'old page' }, sourceIp: { S: '203.0.113.7' },
            },
          },
        },
        { eventName: 'INSERT', dynamodb: { Keys: { pk: { S: 't-2' } }, NewImage: { verdict: { S: 'down' } } } },
        { eventName: 'INSERT', dynamodb: {} }, // no key: dropped
      ],
    });
    expect(changes).toEqual([
      {
        traceId: 't-1', verdict: 'down', oldVerdict: 'up', timestamp: '2026-11-26T10:00:00Z',
        category: 'outdated', comment: 'old page', sourceIp: '203.0.113.7',
      },
      { traceId: 't-2', verdict: 'down' },
    ]);
  });

  it('an event without records gives no changes', () => {
    expect(toFeedbackChanges({})).toEqual([]);
  });
});
