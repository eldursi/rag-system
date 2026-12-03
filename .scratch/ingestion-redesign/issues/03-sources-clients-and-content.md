# 03 - Sources: additive client changes, label phases, parent-id check

Status: ready-for-agent
Blocked by: none
Spec: ../spec.md (sections 2.1, 2.4, 2.5; RD-15, DR-4, DR-13)

## What to build
Reuse `ingestion/sources/*` and the content modules. This ticket is **additive**: it removes no method, field or file that an old caller uses (the old engine and adapters stay until tickets 12 and 17).
- GitLab read result: add the blob id to what `readFile` returns (new field, the old fields stay).
- Confluence label read in phases with a cursor each. Add to `ConfluenceSource` and the client, beside the existing `deprecatedIds()`:
  `findDeprecatedLabel(space, spaceId, cursor)` returning `{labelId | null, next}` and `labelPagesPage(labelId, spaceId, cursor)` returning `{pageIds, next}`.
  Each call is 1 request, may throw `WaitRequired`, and never loops on its own pagination. `deprecatedIds()` stays and may call them.
- Confirm in code that no output field depends on the Confluence parent id (RD-15). Read `confluence-content.ts` (`pageText`, `buildPageMetadata`, `documentForPage`) and the client. Write the result in Comments with the file and line of each field that the body and metadata file contain. Add 1 test: 2 pages that differ only in `parentId` render the same body and metadata bytes. If any output depends on the parent id, stop and ask.
- Check against `research-change-state.md` 1.3 that the page listing without `body-format` returns `version.number` and `_links.webui`. Record in Comments what the fakes assume.
- Keep as is: pacing and retry (RQ-63, RQ-64, RQ-66), `redirect: 'error'`, the 30 s timeout, strict base64 and UTF-8 decoding, and the 1 MB cap in the clients (tickets 10 and 11 drop it, with the tests that pin it).

Failing tests first: `readFile` returns the blob id; `findDeprecatedLabel` and `labelPagesPage` each make exactly 1 request and surface a `Link` cursor; a long `Retry-After` in either throws `WaitRequired` with the seconds; pages that differ only in parent id render equal bytes.

## Done when
- [ ] The failing tests exist, failed for the right reason, and now pass.
- [ ] Every old test still passes without edits. No exported name was removed (`git diff` shows additions only in `ingestion/core/*-source.ts` and `ingestion/sources/*`).
- [ ] The parent-id finding is in Comments.
- [ ] Green checkpoint with test counts.

## Test seam
Fake `fetch` (`ingestion/tests/support/fake-http.ts`, `gitlab-api.ts`). Pure content functions.

## Comments
