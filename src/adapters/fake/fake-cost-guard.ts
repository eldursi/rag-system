// Test double (ADR-0012): the org-wide cap and kill switch in memory. Each call counts, then the
// cap or the kill switch blocks, as in production.
import { ok, type Result } from '../../core/result/result.js';
import type { CostGuardError } from '../../core/errors/errors.js';
import type { Authorization, CostGuardPort } from '../../modules/ports/cost-guard-port.js';

export class FakeCostGuard implements CostGuardPort {
  private count = 0;

  constructor(
    private readonly dailyCap = 10, // a small test cap
    private readonly killed = false,
  ) {}

  async authorizeAnswer(): Promise<Result<Authorization, CostGuardError>> {
    if (this.killed) return ok({ decision: 'blocked', reason: 'kill-switch engaged', cause: 'kill-switch' });
    if (this.count >= this.dailyCap) {
      return ok({ decision: 'blocked', reason: 'org-wide daily cap reached', cause: 'cap' });
    }
    this.count += 1;
    return ok({ decision: 'allowed' });
  }
}
