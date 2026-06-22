// LiveDataPort contract: isolates live Jira lookups from document retrieval so changing
// ticket state can enrich answers without being indexed.
import type { Result } from '../../core/result/result.js';
import type { LiveContext } from '../../core/entities/entities.js';
import type { LiveError } from '../../core/errors/errors.js';

// External-boundary port (ADR-0012): Jira adapter + fake. Time-boxed, fail-soft, read-only —
// Jira changes too fast to index, so it's fetched live at query time (ticket #13).
export interface LiveDataPort {
  // Fetches current issue context in a fail-soft way, because Jira data is too volatile for
  // the nightly indexed corpus.
  fetch(issueKeys: readonly string[]): Promise<Result<LiveContext[], LiveError>>;
}
