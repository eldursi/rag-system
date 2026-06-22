// FakeIngestion adapter: simulates a custom runtime ingestion source. It exists so future
// ingestion orchestration can be tested before GitLab/S3 adapters are allowed by the gate.
import { ok, type Result } from '../../core/result/result.js';
import type { IngestionError } from '../../core/errors/errors.js';
import type { IngestionSourcePort } from '../../modules/ports/ingestion-source-port.js';

// In-memory fake of a custom ingestion source (test double — ADR-0012).
export class FakeIngestion implements IngestionSourcePort {
  // Pins the reported write/tombstone counts so tests can exercise I1-facing behavior without
  // touching source systems or S3.
  constructor(private readonly result = { written: 0, tombstoned: 0 }) {}

  // Returns the configured sync result, preserving the port shape while keeping the skeleton
  // AWS-free and source-free.
  async sync(): Promise<
    Result<{ readonly written: number; readonly tombstoned: number }, IngestionError>
  > {
    return ok(this.result);
  }
}
