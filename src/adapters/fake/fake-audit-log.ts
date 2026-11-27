// Test double (ADR-0012): keeps audit events in memory. `fail=true` forces the typed audit error.
import { err, ok, type Result } from '../../core/result/result.js';
import type { AuditLogError } from '../../core/errors/errors.js';
import type { AuditLogPort, QueryAuditEvent } from '../../modules/ports/audit-log-port.js';

export class FakeAuditLog implements AuditLogPort {
  readonly events: QueryAuditEvent[] = [];

  constructor(private readonly fail = false) {}

  async recordQuery(event: QueryAuditEvent): Promise<Result<void, AuditLogError>> {
    if (this.fail) return err({ kind: 'audit/backend-unavailable', message: 'audit log unavailable' });
    this.events.push(event);
    return ok(undefined);
  }
}
