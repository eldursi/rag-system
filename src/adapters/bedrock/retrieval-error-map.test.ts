// The failure vocabulary both production adapters share, and the one place the degrade/surface
// decision is made.
//
// `toRetrievalError` had no test. It is 28 lines of pure classification with no AWS dependency, and
// it decides something with a real consequence: the Router fails soft on a *transient* retrieval
// error when exact evidence exists, and surfaces everything else. Move one error name across that
// line and a persistent, operator-actionable failure — a wrong knowledge-base id, a revoked IAM
// permission, an exhausted quota — starts returning a quietly degraded answer instead. Under load
// that reads as "quality got worse", not "the system is misconfigured".
//
// So these tests are mostly about the SPLIT, not the individual names. The split is asserted
// against the Router's own transient check rather than a copy of it, because a copy is the thing
// that drifts.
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

/**
 * The kinds the Router treats as degradable, read out of the Router itself.
 *
 * Hard-coding the set here would let this file keep passing while the Router changed underneath
 * it — which is exactly how a safety rule stops being enforced without anyone noticing.
 */
function routerTransientKinds(): Set<string> {
  const router = readFileSync(new URL('../../modules/router/router.ts', import.meta.url), 'utf8');
  const start = router.indexOf('const transient =');
  // End at the statement, not a fixed number of characters: a comment below it that happened to
  // name a retrieval kind would otherwise be read as part of the set.
  const statement = router.slice(start, router.indexOf(';', start));
  const kinds = [...statement.matchAll(/'(retrieval\/[a-z-]+)'/g)].map((m) => m[1]!);
  return new Set(kinds);
}

const TRANSIENT = routerTransientKinds();

describe('the degrade/surface split (the part with a consequence)', () => {
  it('reads a non-empty transient set out of the Router', () => {
    // Without this, an extraction that silently returned nothing would make every "is not
    // degradable" assertion below trivially true.
    expect(TRANSIENT.size).toBeGreaterThan(0);
    expect(TRANSIENT).toContain('retrieval/backend-unavailable');
  });

  it.each([
    ['AccessDeniedException', 'the deploy role lost a permission'],
    ['ResourceNotFoundException', 'the knowledge-base id is wrong'],
    ['ServiceQuotaExceededException', 'a quota is exhausted, which persists under load'],
    ['ValidationException', 'we shaped the query wrongly'],
  ])('%s surfaces and is never degraded (%s)', (name) => {
    const kind = toRetrievalError(awsError(name)).kind;
    expect(TRANSIENT.has(kind), `${name} -> ${kind}, which the Router would degrade`).toBe(false);
  });

  it.each([
    ['ThrottlingException'],
    ['InternalServerException'],
    ['DependencyFailedException'],
    ['BadGatewayException'],
  ])('%s is degradable, because retrying it can succeed', (name) => {
    expect(TRANSIENT.has(toRetrievalError(awsError(name)).kind)).toBe(true);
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
