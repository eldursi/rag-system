// Classifier: identifiers only drive the exact lookup for
// `related` links. The deliberate limits of the regexes are pinned too, so a pattern change is a
// decision made on purpose.
import { describe, it, expect } from 'vitest';
import { detectIdentifiers } from './classifier.js';

describe('classifier', () => {
  it('detects a Jira identifier', () => {
    expect(detectIdentifiers('What is the status of PROJ-1234?')).toEqual([{ kind: 'jira-key', value: 'PROJ-1234' }]);
  });

  it('detects a feature flag and a route', () => {
    expect(detectIdentifiers('toggle new_checkout_flag')).toEqual([{ kind: 'feature-flag', value: 'new_checkout_flag' }]);
    expect(detectIdentifiers('who owns /api/payments').some((i) => i.kind === 'route')).toBe(true);
  });

  it('a plain question has no identifiers', () => {
    expect(detectIdentifiers('How do our services depend on each other?')).toHaveLength(0);
  });
});

describe('the deliberate limits of the patterns', () => {
  it('an error code is indistinguishable from a Jira key', () => {
    // No error-code catalogue exists, so AUTH-4031 becomes a jira-key lookup that misses.
    expect(detectIdentifiers('what does error code AUTH-4031 mean?')).toEqual([
      { kind: 'jira-key', value: 'AUTH-4031' },
    ]);
  });

  it('a route also matches the service-repo shape', () => {
    // 2 lookups, one of which cannot hit. Harmless: a miss is an omission.
    expect(detectIdentifiers('what service serves /api/payments?')).toEqual([
      { kind: 'route', value: '/api/payments' },
      { kind: 'service-repo', value: 'api/payments' },
    ]);
  });

  it('a feature flag needs the _flag suffix, so a bare snake_case name does not match', () => {
    // The sample corpus names its flags without the suffix (new_checkout_v2, ledger_async_post),
    // so it cannot show the feature-flag path.
    expect(detectIdentifiers('what is the feature flag new_checkout_v2?')).toEqual([]);
  });
});
