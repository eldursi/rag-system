// IngestionSourcePort contract: covers only custom runtime ingestion paths such as GitLab
// export and diagram-heavy Confluence export, not native managed-KB data sources.
import type { Result } from '../../core/result/result.js';
import type { IngestionError } from '../../core/errors/errors.js';

// External-boundary port for REAL custom-runtime ingestion only (ADR-0012): the GitLab
// export and any custom diagram-space Confluence->S3 export. Native text Confluence is NOT
// an adapter here - it's data-source config on ManagedKbConstruct and self-syncs.
export interface IngestionSourcePort {
  // Syncs one approved employee-readable source with SHA-gated idempotent writes, because I1
  // requires unchanged documents not to trigger reprocessing.
  sync(): Promise<Result<{ readonly written: number; readonly tombstoned: number }, IngestionError>>;
}
