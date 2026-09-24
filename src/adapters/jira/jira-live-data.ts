// JiraLiveData: the production LiveDataPort adapter (ticket #13). Fetches current Jira issue
// context at query time because Jira state changes too fast to index. Three non-negotiables from
// the port contract + ADR: **read-only**, **time-boxed**, **fail-soft** (a Jira outage must
// degrade to doc-only answers, never break them).
//
// Current proof: this production adapter sits behind LiveDataPort with an injected `JiraHttp`
// seam, and IS wired into the Router - `router.ts:150` calls `liveOverlay()` on every classified
// query. It is ON only when the Jira env vars are set; with them unset the overlay is skipped and
// answers are doc-only. A failure degrades rather than breaks, and is audited as `liveDegraded`.
//
// Invariants: #4 - never throw across the boundary; every failure becomes a typed LiveError in a
// Result. Best-effort enrichment: per-issue problems are absorbed, only a total failure surfaces.
import { ok, err, type Result } from '../../core/result/result.js';
import type { LiveContext } from '../../core/entities/entities.js';
import type { LiveError } from '../../core/errors/errors.js';
import type { LiveDataPort } from '../../modules/ports/live-data-port.js';
import type { JiraHttp } from './client.js';

export interface JiraLiveDataConfig {
  // Per-request time box (fail-soft): a slow Jira must not stall the answer path. Default 2s.
  readonly timeoutMs?: number;
  // Hard cap on how many issues one call will fetch - bounds fan-out so a query that names many
  // keys can't open an unbounded number of concurrent requests (Codex M1). Default 20.
  readonly maxIssues?: number;
}

// Per-issue outcome, so the batch can apply the fail-soft policy below without throwing.
type Outcome =
  | { kind: 'ok'; context: LiveContext }
  | { kind: 'notfound' } // 404 → the issue simply doesn't exist; omit it, not an error
  | { kind: 'timeout' }
  | { kind: 'unavailable' };

interface JiraIssueBody {
  key?: string; // Jira echoes the CANONICAL key (handles moved/case-variant keys) - prefer it.
  fields?: { summary?: string; status?: { name?: string } };
}

export class JiraLiveData implements LiveDataPort {
  private readonly timeoutMs: number;
  private readonly maxIssues: number;

  constructor(
    private readonly http: JiraHttp,
    config: JiraLiveDataConfig = {},
  ) {
    // Validate config at construction (cold start) so a bad value fails fast HERE rather than
    // throwing a RangeError out of AbortSignal.timeout across the port boundary at query time
    // (Codex M2). 60s is a generous upper bound for an internal live tool.
    const timeout = config.timeoutMs ?? 2000;
    if (!Number.isInteger(timeout) || timeout <= 0 || timeout > 60_000) {
      throw new Error(`JiraLiveData timeoutMs must be an integer in (0, 60000], got ${String(timeout)}`);
    }
    const max = config.maxIssues ?? 20;
    if (!Number.isInteger(max) || max <= 0) {
      throw new Error(`JiraLiveData maxIssues must be a positive integer, got ${String(max)}`);
    }
    this.timeoutMs = timeout;
    this.maxIssues = max;
  }

  async fetch(issueKeys: readonly string[]): Promise<Result<LiveContext[], LiveError>> {
    if (issueKeys.length === 0) return ok([]);
    // Dedupe so a repeated key isn't fetched twice; cap fan-out at maxIssues (Codex M1 - bounded,
    // not a silent unbounded sweep). Order of enrichment is not contractual.
    const keys = [...new Set(issueKeys)].slice(0, this.maxIssues);
    const outcomes = await Promise.all(keys.map((k) => this.fetchOne(k)));

    const contexts: LiveContext[] = [];
    let timeouts = 0;
    let unavailable = 0;
    for (const o of outcomes) {
      if (o.kind === 'ok') contexts.push(o.context);
      else if (o.kind === 'timeout') timeouts++;
      else if (o.kind === 'unavailable') unavailable++;
      // 'notfound' is intentionally ignored - a missing issue is not a failure.
    }

    // Best-effort: if we enriched anything, return it (partial live context still helps).
    if (contexts.length > 0) return ok(contexts);
    // Nothing enriched: surface a typed soft-failure so the caller can note live was down - but a
    // pure batch of 404s is just "nothing to add", which is ok([]), not an error.
    if (unavailable > 0) return err({ kind: 'live/unavailable', message: 'Jira unavailable for all requested issues' });
    if (timeouts > 0) return err({ kind: 'live/timeout', message: `Jira timed out after ${this.timeoutMs}ms` });
    return ok([]);
  }

  // Bounds EACH request by a hard wall-clock deadline in addition to the abort signal, so even an
  // injected JiraHttp that ignores the signal cannot stall the answer path (Codex M1). The losing
  // request promise may linger, but the real fetch client also aborts via the signal.
  private async fetchOne(key: string): Promise<Outcome> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<Outcome>((resolve) => {
      timer = setTimeout(() => resolve({ kind: 'timeout' }), this.timeoutMs);
    });
    try {
      return await Promise.race([this.request(key), deadline]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // The actual call + mapping. Returns an Outcome (never rejects) so Promise.race stays clean.
  private async request(key: string): Promise<Outcome> {
    // AbortSignal.timeout fires a TimeoutError, bounding the underlying request (time-boxed).
    const signal = AbortSignal.timeout(this.timeoutMs);
    try {
      const res = await this.http.get(
        `/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,status`,
        signal,
      );
      // NOTE: Jira Cloud returns 404 for BOTH "not found" and "no permission to view" - we omit
      // both per ticket #13 (best-effort), so an omission is not proof the issue doesn't exist.
      if (res.status === 404) return { kind: 'notfound' };
      // 401/403 (auth/permission) and 5xx (Jira fault) are all "can't trust live" → unavailable.
      if (res.status !== 200) return { kind: 'unavailable' };
      const body = (await res.json()) as JiraIssueBody;
      return {
        kind: 'ok',
        context: {
          // Prefer Jira's canonical key (moved/case-variant keys resolve to a different key) so
          // live context isn't mislabeled (Codex M3); fall back to the requested key.
          issueKey: typeof body.key === 'string' && body.key ? body.key : key,
          summary: body.fields?.summary ?? '',
          status: body.fields?.status?.name ?? 'Unknown',
        },
      };
    } catch (e) {
      // Time box trip (TimeoutError/AbortError) vs network/parse error - both fail soft.
      const name = (e as { name?: string } | null)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') return { kind: 'timeout' };
      return { kind: 'unavailable' };
    }
  }
}
