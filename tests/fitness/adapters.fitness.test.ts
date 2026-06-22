// Fitness test file: tracks the ADR-0012 boundary-vs-real-seam rule while the repo is still
// pre-gate and only fake adapters are allowed.
import { describe, it, expect } from 'vitest';
import { FakeRetrieval } from '../../src/adapters/fake/fake-retrieval.js';
import { FakeExactLookup } from '../../src/adapters/fake/fake-exact-lookup.js';
import { FakeLiveData } from '../../src/adapters/fake/fake-live-data.js';
import { FakeCostGuard } from '../../src/adapters/fake/fake-cost-guard.js';
import { FakeGrounding } from '../../src/adapters/fake/fake-grounding.js';
import { FakeIngestion } from '../../src/adapters/fake/fake-ingestion.js';
import { FakeAuditLog } from '../../src/adapters/fake/fake-audit-log.js';

// FITNESS (ADR-0012, author-owned): the SPLIT adapter rule.
//  - External-boundary ports: exactly one real adapter + one fake (preserves no-AWS-in-core).
//  - Real seam: a port is a real seam ONLY with >=2 PRODUCTION adapters (a fake never counts).
// Pre-gate (ADR-0013) only the fakes exist, so the production-adapter assertions are `it.todo`
// — visibly pending, not silently absent or weakened.
// Groups adapter-rule checks so pre-gate fake coverage and post-gate production adapter TODOs
// stay visible in one place.
describe('fitness: adapter rule (ADR-0012)', () => {
  // Verifies every current port has a fake, because the AWS-free skeleton must be testable
  // before real adapters are implemented.
  it('every port has a fake test double', () => {
    expect(new FakeRetrieval()).toBeInstanceOf(FakeRetrieval);
    expect(new FakeExactLookup()).toBeInstanceOf(FakeExactLookup);
    expect(new FakeLiveData()).toBeInstanceOf(FakeLiveData);
    expect(new FakeCostGuard()).toBeInstanceOf(FakeCostGuard);
    expect(new FakeGrounding()).toBeInstanceOf(FakeGrounding);
    expect(new FakeIngestion()).toBeInstanceOf(FakeIngestion);
    expect(new FakeAuditLog()).toBeInstanceOf(FakeAuditLog);
  });

  // Real-seam: RetrievalPort needs Retrieve + verified agentic runtime op (two production adapters).
  it.todo('RetrievalPort is a real seam: >=2 production adapters — blocked by #6/#7 gate');

  // Boundary ports each get exactly one production adapter once their AWS slice lands.
  it.todo('ExactLookupPort/LiveDataPort/CostGuardPort/GroundingPort/AuditLogPort: 1 real adapter each — blocked by gate');
});
