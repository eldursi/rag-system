import { err, ok, type Result } from '../../core/result/result.js';
import type { FreshnessError } from '../../core/errors/errors.js';
import type { FreshnessAdmission, FreshnessGatePort } from '../../modules/ports/freshness-gate-port.js';

// Test-only gate. Production never defaults to this: createProductionApp supplies the Dynamo
// implementation, while tests select the exact fresh/stale/pause state they need.
export class FakeFreshnessGate implements FreshnessGatePort {
  constructor(private readonly state: 'available' | 'paused' | 'stale' | 'unavailable' = 'available') {}

  async authorizeAnswering(): Promise<Result<FreshnessAdmission, FreshnessError>> {
    switch (this.state) {
      case 'available': return ok({ decision: 'available' });
      case 'paused': return ok({ decision: 'blocked', cause: 'paused', reason: 'answers are paused while urgent withdrawal is verified' });
      case 'stale': return ok({ decision: 'blocked', cause: 'stale-or-unknown', reason: 'evidence is stale or its indexed snapshot is unknown' });
      case 'unavailable': return err({ kind: 'freshness/backend-unavailable', message: 'freshness control unavailable' });
    }
  }
}
