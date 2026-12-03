# 04 — Port the import path: engine run, claim, retries, sources, cleanup

Status: ready-for-agent
Blocked by: 02
Spec: ../spec.md (sections 3 F1-F10 F15 F16, 5 R4 R5 R7 R8 R10 R11)

## What to build
- `ingestion/core/`: the engine run (`importBatch`, checkpoints every 25 documents, saved listings,
  `more`, `wait`), the checkpoint claim and repair, the worker (owner check, time margin 120 s,
  result `more`, `retry`, `complete`, `failed`), the retry policy and rate limit, cleanup of removed
  projects or spaces, and the GitLab and Confluence adapters.
- `ingestion/sources/`: the GitLab and Confluence HTTP clients on `fetch`:
  `AbortSignal.timeout(30_000)`, 1 `isTransient` rule, `redirect: 'error'` (R7). Strict base64 and
  `TextDecoder('utf-8', { fatal: true })` (R5).
- `ingestion/aws/`: the S3 object store and the checkpoint store with `IfMatch` and `IfNoneMatch`
  (R4), the Secrets Manager readers, the allowlist loader.
- `ingestion/handlers/`: `gitlab-import.ts`, `confluence-import.ts`, `cleanup-removed-content.ts`.
- Log lines keep the literal terms `RAG_INGEST_HELD_BACK`, `RAG_INGEST_PROJECT_STALE` and
  `RAG_INGEST_SCOPE_DONE` (R10).
- Export `TIME_MARGIN_MS` and `CHECKPOINT_EVERY` from 1 module (R11).
- Port `scripts/gen_seed_metadata.py` and `scripts/gen_confluence_samples.py` to TypeScript;
  regenerate the committed samples.

Add `@aws-sdk/client-s3` and `client-secrets-manager` (D3).

## Done when
- [ ] TypeScript twins of every remaining Python test file, including `test_import_concurrency`,
      `test_error_policy`, `test_retry`, `test_resumable_listing`, `test_interrupted_export`,
      `test_change_only_sync`, `test_withdrawn_content`, `test_project_isolation`,
      `test_import_completeness`, `test_checkpoint*`, `test_cleanup_*`, `test_gitlab_client`,
      `test_allowlist`, the config tests and `test_lambda_entry_points`. The fakes in
      `ingestion/tests/support/` become TypeScript.
- [ ] A checklist in Comments maps each Python test to its twin or a written reason to drop it.
- [ ] A broken base64 or non-UTF-8 GitLab answer leaves the stored document unchanged (R5).
- [ ] The regenerated samples in `sample-corpus/` and `sample-confluence/` are reviewed once; the
      sample tests pass against the TypeScript generators.
- [ ] Green checkpoint, all 4, with test counts.

## Test seam
Vitest; fake source APIs and an in-memory S3 with ETags.

## Comments
