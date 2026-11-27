// FakeCostGuard adapter: simulates the production org-wide cap and kill switch in memory.
// It lets Router tests exercise ADR-0007 behavior without DynamoDB, SSM, or Budgets.
import { ok, type Result } from '../../core/result/result.js';
import type { CostGuardError } from '../../core/errors/errors.js';
import type { Authorization, CostGuardPort } from '../../modules/ports/cost-guard-port.js';

// In-memory fake of the org-wide atomic query-count counter (ADR-0007 shape; test double).
// Mirrors the production semantics: each fresh execution counts, then the cap or kill-switch blocks.
export class FakeCostGuard implements CostGuardPort {
  private count = 0;

  // Configures the fake cap and kill-switch state so tests can force allowed, blocked, and
  // retry paths deterministically.
  constructor(
    private readonly dailyCap = 10, // a small test cap; the production default is DEFAULT_DAILY_CAP, 40 (infra/config.ts, D-177)
    private readonly killed = false,
  ) {}

  // Authorizes a fake answer-lane execution and blocks once the org-wide cap is reached.
  async authorizeAgenticCall(): Promise<Result<Authorization, CostGuardError>> {
    if (this.killed) return ok({ decision: 'blocked', reason: 'kill-switch engaged', cause: 'kill-switch' });
    if (this.count >= this.dailyCap) {
      return ok({ decision: 'blocked', reason: 'org-wide daily cap reached', cause: 'cap' });
    }
    this.count += 1;
    return ok({ decision: 'allowed' });
  }
}
