// Fake freshness gate: returns a chosen index state (current, stale, never synced, partial) or
// the operator pause, so tests exercise the D-75 rule that only the pause blocks.
import { err, ok, type Result } from '../../core/result/result.js';
import type { FreshnessError } from '../../core/errors/errors.js';
import type { FreshnessAdmission, FreshnessGatePort, IndexStatus } from '../../modules/ports/freshness-gate-port.js';

export type FakeFreshnessState = 'available' | 'paused' | 'stale' | 'never-synced' | 'partial' | 'unavailable';

const CURRENT: IndexStatus = { updatedAt: '2026-11-18T03:00:00.000Z', stale: false, partial: false };

// Test-only gate. Production never defaults to this: createProductionApp supplies the Dynamo
// implementation, while tests select the exact index/pause state they need.
export class FakeFreshnessGate implements FreshnessGatePort {
  constructor(private readonly state: FakeFreshnessState = 'available') {}

  async authorizeAnswering(): Promise<Result<FreshnessAdmission, FreshnessError>> {
    switch (this.state) {
      case 'available': return ok({ decision: 'available', index: CURRENT });
      case 'paused': return ok({ decision: 'blocked', index: CURRENT, reason: 'answers are paused while urgent withdrawal is verified' });
      case 'stale': return ok({ decision: 'available', index: { updatedAt: '2026-11-01T03:00:00.000Z', stale: true, partial: false } });
      case 'never-synced': return ok({ decision: 'available', index: { updatedAt: null, stale: true, partial: false } });
      case 'partial': return ok({ decision: 'available', index: { ...CURRENT, partial: true } });
      case 'unavailable': return err({ kind: 'freshness/backend-unavailable', message: 'freshness control unavailable' });
    }
  }
}
