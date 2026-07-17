// FakeCostGuard adapter: simulates the production org-wide cap and kill switch in memory.
// It lets Router tests exercise ADR-0007 behavior without DynamoDB, SSM, or Budgets.
import { ok, type Result } from '../../core/result/result.js';
import type { CostGuardError } from '../../core/errors/errors.js';
import type { Authorization, CostGuardPort } from '../../modules/ports/cost-guard-port.js';

// In-memory fake of the org-wide atomic query-count counter (ADR-0007 shape; test double).
// Mirrors the production semantics: idempotent on retry, blocks at the cap or on kill-switch.
export class FakeCostGuard implements CostGuardPort {
  private count = 0;
  private readonly seen = new Set<string>();

  // Configures the fake cap and kill-switch state so tests can force allowed, blocked, and
  // retry paths deterministically.
  constructor(
    private readonly dailyCap = 2000, // ADR-0007 default (~2,000/day); real number reconciled after measured usage/billing
    private readonly killed = false,
  ) {}

  // Authorizes a fake agentic call while preserving idempotency, because the real counter must
  // avoid charging retries twice and must block once the org-wide cap is reached.
  async authorizeAgenticCall(idempotencyKey: string): Promise<Result<Authorization, CostGuardError>> {
    if (this.killed) return ok({ decision: 'blocked', reason: 'kill-switch engaged', cause: 'kill-switch' });
    if (this.seen.has(idempotencyKey)) return ok({ decision: 'allowed' }); // idempotent retry
    if (this.count >= this.dailyCap) {
      return ok({ decision: 'blocked', reason: 'org-wide daily cap reached', cause: 'cap' });
    }
    this.count += 1;
    this.seen.add(idempotencyKey);
    return ok({ decision: 'allowed' });
  }
}
