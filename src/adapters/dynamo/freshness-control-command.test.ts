import { describe, expect, it } from 'vitest';
import { controlCommand, parseFreshnessControl } from '../../../scripts/freshness-control.js';

describe('freshness operator control', () => {
  it('latches pause with an operator and reason', () => {
    const request = parseFreshnessControl(['pause', '--table', 'freshness', '--operator', 'Hiba', '--reason', 'withdraw document']);
    const command = controlCommand(request, '2026-09-23T12:00:00Z');
    expect(command.input).toMatchObject({
      Key: { pk: 'pause' },
      UpdateExpression: 'SET engaged = :engaged, reason = :reason, engagedAt = :now, #operator = :operator',
      ExpressionAttributeNames: { '#operator': 'operator' },
      ExpressionAttributeValues: expect.objectContaining({ ':engaged': true, ':reason': 'withdraw document' }),
    });
  });

  it('refuses resume unless every evidence projection was verified and recorded', () => {
    expect(() => parseFreshnessControl(['resume', '--table', 'freshness', '--operator', 'Hiba'])).toThrow('--s3-verified');
    const request = parseFreshnessControl([
      'resume', '--table', 'freshness', '--operator', 'Hiba',
      '--s3-verified', '--exact-verified', '--semantic-verified',
      '--verification-reference', 'incident-42',
    ]);
    const command = controlCommand(request, '2026-09-23T12:00:00Z');
    expect(command.input).toMatchObject({
      Key: { pk: 'pause' },
      ExpressionAttributeValues: expect.objectContaining({ ':engaged': false, ':verification': 'incident-42', ':verified': true }),
    });
  });
});
