// FakeAuditLog adapter: captures ADR-0009 query audit events in memory for serving tests.
// It verifies the handler logs the required fields before a real CloudWatch adapter exists.
import { err, ok, type Result } from '../../core/result/result.js';
import type { AuditLogError } from '../../core/errors/errors.js';
import type { AuditLogPort, QueryAuditEvent } from '../../modules/ports/audit-log-port.js';

// In-memory fake of the request audit sink (test double - ADR-0012).
export class FakeAuditLog implements AuditLogPort {
  readonly events: QueryAuditEvent[] = [];

  // Allows tests to force audit backend failure, because the serving layer must fail closed
  // when it cannot record the no-SSO MVP audit trail.
  constructor(private readonly fail = false) {}

  // Records one audit event or returns a typed failure so tests can assert both normal and
  // fail-closed paths without a real log sink.
  async recordQuery(event: QueryAuditEvent): Promise<Result<void, AuditLogError>> {
    if (this.fail) return err({ kind: 'audit/backend-unavailable', message: 'audit log unavailable' });
    this.events.push(event);
    return ok(undefined);
  }
}
