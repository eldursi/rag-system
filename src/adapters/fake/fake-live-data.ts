// FakeLiveData adapter: simulates the Jira live-data boundary. It lets live-enrichment
// callers exercise the port without Jira credentials or network access.
import { ok, err, type Result } from '../../core/result/result.js';
import type { LiveContext } from '../../core/entities/entities.js';
import type { LiveError } from '../../core/errors/errors.js';
import type { LiveDataPort } from '../../modules/ports/live-data-port.js';

// In-memory fake of the Jira live tool (test double — ADR-0012). Pass a LiveError to simulate a
// soft failure (Jira down/timeout) so the Router's fail-soft overlay path can be exercised.
export class FakeLiveData implements LiveDataPort {
  constructor(private readonly failure?: LiveError) {}

  // Builds predictable live issue summaries so tests can verify enrichment behavior without
  // depending on mutable Jira state (or returns the configured failure).
  async fetch(issueKeys: readonly string[]): Promise<Result<LiveContext[], LiveError>> {
    if (this.failure) return err(this.failure);
    return ok(
      issueKeys.map((k) => ({ issueKey: k, summary: `Live summary for ${k}`, status: 'In Progress' })),
    );
  }
}
