# 11 - Confluence adapter

Status: ready-for-agent
Blocked by: 03, 06, 08
Spec: ../spec.md (section 2.5; DR-4, DR-13; RD-14, RD-15)
(Blocked by 08 because the integration tests run the real scope run.)

## What to build
A new `ingestion/core/confluence-scope-adapter.ts` that implements the `ScopeAdapter` port of ticket 06. The old `confluence-adapter.ts` stays until ticket 17.
- Resolve the space id once (kept in `cursor.spaceId`).
- Phase `pages`: list current pages without bodies (250 a page, `Link` cursor). Phase `label`: `findDeprecatedLabel` with its cursor. Phase `labelPages`: `labelPagesPage` with its cursor (ticket 03). Each phase keeps its own cursor and its partial results in the saved listing (spec 2.2). Check the time before each request. `WaitRequired` pauses with the wait. Any failure after retries throws `ListingUnavailable`. Never a partial set. With no `deprecated` label, the last 2 phases cost 1 call.
- Token (DR-4, RD-15): `<version>:<0|1>:<8 hex of SHA-256 of the title>`, built by 1 function with a test. No parent id (ticket 03 confirmed it; if its Comments say otherwise, stop and ask).
- The listing is a **complete inventory**. Refs are pages with no entry, a token different from `docs[key].v`, or in `refetch`. Removals are stored keys that no listing of this space reported. A page moved between configured spaces gets a new key under the new space and is removed from the old (RQ-17).
- An `unread-3-runs` record whose page is listed is a ref once per import.
- `read(ref)` returns the discriminated result of ticket 06: `{kind: "read", doc, v: token}`; `{kind: "unread", v: token, reason}` when the read fails after retries; `{kind: "permanent", v: token, reason}` for a body that is not UTF-8. The token is the one built from the listing.
- A label flip changes the token, so the page is read again. An unchanged body fails the body gate, so only the metadata file is written (RQ-20, RQ-31).
- Only `status=current`; `body-format=export_view` (RQ-6, RQ-51). Drop the 1 MB cap in `sources/confluence-client.ts` (RD-8) and update the client tests that pin it.

Failing tests first (RQ-6, RQ-16, RQ-17, RQ-20, RQ-25, RQ-31, RQ-36, RQ-51, RQ-60):
- a version bump, a title change and a label flip each lead to 1 read; a parent change alone leads to none (RD-15); an unchanged page leads to none;
- a label flip with the same body writes only the metadata file (real scope run, fakes);
- a page missing from the listing is removed; a trashed page (missing from the current listing) is removed;
- a failed listing page, a failed label find or a failed label page throws `ListingUnavailable` and removes nothing;
- **bounded continuation in the label phases:** the time runs out between the `pages` phase and the `label` phase, then inside `labelPages`; each pause saves the phase and cursor, and the next call resumes at exactly that request (count the requests); a `Retry-After` of 120 s inside `labelPages` returns `retry` with 120 and keeps the labelled ids so far;
- **identity through the real engine:** a page whose read fails in 3 runs is held back with its token as `v` (read the state file); the next import reads it once and a success releases it; a new version of the page (new token) is read at once;
- a pause after the label was found and before the first `labelPagesPage` request saves `labelId`; the next call resumes with that id and makes no second `findDeprecatedLabel` request (count the requests);
- a paused listing resumes at the saved URL;
- a moved page ends under its new key only;
- an inventory that omits a failing page drops its record; a failed listing keeps it.

## Done when
- [ ] The failing tests exist, failed for the right reason, and pass.
- [ ] A 2-space, 2-run test with the real scope run, fake Confluence API, fake stores: run 1 writes, run 2 writes 0 objects and makes only the listing calls.
- [ ] Hand mutation checks: leave the label flag out of the token; a test fails. Skip the cursor save in `labelPages`; a test fails.
- [ ] Coverage at least 90 % lines and branches.
- [ ] Green checkpoint with test counts.

## Test seam
Fake Confluence API over fake `fetch`. Fake state and corpus stores. The real scope run.

## Comments
- From ticket 03 (lead, 2026-12-03): `findDeprecatedLabel` returns the first space label named `deprecated`;
  the old `deprecatedIds()` used all of them. Decide here: read every matching label id (the `labelPages`
  phase then iterates a list) or record that only 1 label counts. Test a space with 2 labels named
  `deprecated` (prefixes `global` and `my`).

- From ticket 07 (2026-12-03): `list` returns `{wait, saved}` and never throws `WaitRequired`, also on the first request. An unchanged head returns an empty delta at the cursor, so the 0-write path is taken.
