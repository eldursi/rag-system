// FakeLiveData adapter: simulates the Jira live-data boundary. It lets live-enrichment
// callers exercise the port without Jira credentials or network access.
import { ok, type Result } from '../../core/result/result.js';
import type { LiveContext } from '../../core/entities/entities.js';
import type { LiveError } from '../../core/errors/errors.js';
import type { LiveDataPort } from '../../modules/ports/live-data-port.js';

// In-memory fake of the Jira live tool (test double — ADR-0012).
export class FakeLiveData implements LiveDataPort {
  // Builds predictable live issue summaries so tests can verify enrichment behavior without
  // depending on mutable Jira state.
  async fetch(issueKeys: readonly string[]): Promise<Result<LiveContext[], LiveError>> {
    return ok(
      issueKeys.map((k) => ({ issueKey: k, summary: `Live summary for ${k}`, status: 'In Progress' })),
    );
  }
}
