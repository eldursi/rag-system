// NoopLiveData: the production LiveDataPort used when Jira live enrichment is NOT configured
// (no Jira credentials in the environment). It always returns "nothing to add" so the Router's
// live overlay is a clean no-op - the exact tier answers from documents alone. This keeps the
// live tier WIRED (the seam is connected) while the system stays local-first until the owner
// supplies Jira config (compose.ts selects JiraLiveData once JIRA_BASE_URL/EMAIL/TOKEN are set).
//
// Distinct from FakeLiveData (a TEST double that fabricates issue summaries): this is a real
// production adapter whose behaviour - return nothing - is correct when live is off.
import { ok, type Result } from '../../core/result/result.js';
import type { LiveContext } from '../../core/entities/entities.js';
import type { LiveError } from '../../core/errors/errors.js';
import type { LiveDataPort } from '../../modules/ports/live-data-port.js';

export class NoopLiveData implements LiveDataPort {
  async fetch(_issueKeys: readonly string[]): Promise<Result<LiveContext[], LiveError>> {
    return ok([]);
  }
}
