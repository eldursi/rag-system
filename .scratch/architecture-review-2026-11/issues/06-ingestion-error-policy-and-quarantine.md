# 06 — Ingestion error policy and quarantine in the shared engine

Status: ready-for-agent
Blocked by: 27
Plan row: R6
Spec: ../spec.md

## What to build
Add one error policy to the shared ingestion engine (ticket 27), so every source gets it. Transient = HTTP 5xx, 429, timeouts, connection resets: up to 4 attempts, exponential backoff from 1 s with full jitter, capped at 20 s per wait; honour `Retry-After` up to 60 s; total retry time per run capped at 180 s. Permanent = text that is not UTF-8, or a document over 1 MB: quarantine it. The sync state records each quarantined document with its path, the GitLab `blob_id` or Confluence page version that failed, and the reason. It is fetched again only when the source reports a different blob id or version, including during a full fallback walk (ticket 18), so a force-push does not re-fetch an unchanged bad file. Each quarantine writes one structured log line `RAG_INGEST_QUARANTINE` (source, project or space, path, reason); a metric filter and alarm route it to OpsAlerts. A document that still fails after retries is "unread": its existing object stays, and its project is not advanced (ticket 18), so the next run tries again.

## Done when
- [ ] A non-UTF-8 fixture is quarantined; other documents and projects are unaffected; nothing is Tombstoned.
- [ ] A 429-then-200 fixture succeeds; a fixture that exceeds the retry budget leaves the old object in place and does not advance its project.
- [ ] A quarantined document is not fetched again while its blob id or version is unchanged, also during a full fallback walk (force-push fixture), and is fetched when it changes.
- [ ] The quarantine metric filter and alarm synthesize (fitness).
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Ingestion (`run_sync` on the engine with fakes) + infrastructure (sync-alarms fitness).

## Notes
Keeps today's fail-closed rule: nothing is ever Tombstoned because it could not be read. A per-file Manifest is no longer needed: change detection comes from commits and page versions (ticket 18). Blob ids are stored only for quarantined GitLab files.

## Comments
