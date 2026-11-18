// The failure vocabulary both production adapters share.
//
// `toRetrievalError` is 28 lines of pure classification with no AWS dependency. Until ticket 43
// (D-53) the Router failed soft on a *transient* retrieval error when exact evidence existed, so
// the transient/permanent split had a consequence and these tests read it out of the Router. Every
// question is now generated, grounded and capped: the Router has no degrade path, and the split
// only names the failure for the audit record and the operator. The first test pins that the
// degrade path stays gone.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { toRetrievalError } from './retrieval-error-map.js';
import type { RetrievalError } from '../../core/errors/errors.js';

/** An SDK-shaped error: the AWS SDK v3 signals the failure class through `name`. */
function awsError(name: string, message = 'boom'): Error {
  const e = new Error(message);
  e.name = name;
  return e;
}

describe('no degrade path (ticket 43, D-53)', () => {
  it('the Router no longer fails soft on transient retrieval errors', () => {
    // Read out of the Router itself, not a copy: a reintroduced `const transient =` set would be the
    // exact-lane fail-soft coming back without a decision.
    const router = readFileSync(new URL('../../modules/router/router.ts', import.meta.url), 'utf8');
    expect(router.includes('const transient =')).toBe(false);
  });
});

describe('the individual mappings', () => {
  it.each([
    ['ValidationException', 'retrieval/invalid-query'],
    ['AccessDeniedException', 'retrieval/permanent'],
    ['ResourceNotFoundException', 'retrieval/permanent'],
    ['ServiceQuotaExceededException', 'retrieval/permanent'],
    ['TimeoutError', 'retrieval/timeout'],
    ['RequestTimeout', 'retrieval/timeout'],
    ['ThrottlingException', 'retrieval/backend-unavailable'],
    ['InternalServerException', 'retrieval/backend-unavailable'],
    ['DependencyFailedException', 'retrieval/backend-unavailable'],
    ['BadGatewayException', 'retrieval/backend-unavailable'],
  ] as [string, RetrievalError['kind']][])('%s -> %s', (name, kind) => {
    expect(toRetrievalError(awsError(name)).kind).toBe(kind);
  });

  it('matches a timeout by name shape, not an exact string', () => {
    // The SDK is not consistent about which timeout name it raises, so the map tests the shape.
    for (const n of ['TimeoutError', 'RequestTimeoutException', 'ConnectionTimeoutError']) {
      expect(toRetrievalError(awsError(n)).kind).toBe('retrieval/timeout');
    }
  });

  it('classifies by name and does not read the message', () => {
    // A message that mentions a different failure must not move the classification: message text
    // is operator-facing detail (D-36), never a control signal.
    expect(toRetrievalError(awsError('ThrottlingException', 'AccessDenied for role X')).kind).toBe(
      'retrieval/backend-unavailable',
    );
  });
});

describe('what happens to an error the map has never seen', () => {
  // A DELIBERATE default, pinned so changing it is a decision rather than an accident: an
  // unrecognised failure is treated as transient. That is survivable here — the Router only
  // degrades when it already holds exact evidence, and records the kind in the ADR-0009 audit, so
  // the degradation is observable rather than silent. It is written down because the repo's
  // instinct elsewhere is the opposite (D-33, D-41 both closed fail-open defaults).
  it.each([
    ['an unrecognised service error', awsError('SomeNewException')],
    ['a plain Error with no AWS name', new Error('socket hang up')],
    ['a thrown string', 'not an error object' as unknown],
    ['null', null as unknown],
    ['undefined', undefined as unknown],
  ])('%s is treated as transient', (_label, thrown) => {
    expect(toRetrievalError(thrown).kind).toBe('retrieval/backend-unavailable');
  });

  it('never throws, whatever it is handed (invariant #4)', () => {
    // The adapters call this inside a catch. If it threw, the typed Result contract would be
    // broken at the one point that exists to uphold it.
    for (const thrown of [null, undefined, 0, '', {}, [], Symbol('s'), new Error('x')]) {
      expect(() => toRetrievalError(thrown)).not.toThrow();
    }
  });
});

describe('the message survives for the audit record', () => {
  it('carries the original text through, for every kind', () => {
    // D-36 made the serving boundary responsible for caller-safe copy, on the condition that the
    // operator detail is preserved behind it. If the map dropped the message, the traceId would
    // lead to a record with nothing in it.
    for (const name of ['ValidationException', 'AccessDeniedException', 'ThrottlingException']) {
      expect(toRetrievalError(awsError(name, 'region eu-west-1, kb-abc123')).message).toContain(
        'kb-abc123',
      );
    }
  });
});
