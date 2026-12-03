# 06 - Core: planner rules and the listing port

Status: ready-for-agent
Blocked by: 05
Spec: ../spec.md (sections 2.6, 2.7 write order, 3; DR-4, DR-6, DR-8, DR-13, DR-14; RD-14)

## What to build
`ingestion/core/plan.ts`, pure, and the port between the adapters and the scope run (`core/scope-adapter.ts`). New files; the old engine stays until ticket 17.
- The adapter port `ScopeAdapter`: `list(state, scope, resume, shouldStop)` returns 1 of `{done: Listing}`, `{paused: Saved}`, `{wait: seconds, saved}`; throws `ListingUnavailable`. `Listing` is `{kind: "inventory" | "delta", target, refs, removals}`; each ref is `{key, v | null, read info}`. `read(ref)` returns 1 discriminated result, exported from this file: `{kind: "read", doc, v}`, `{kind: "unread", v, reason}` or `{kind: "permanent", v, reason}`. `v` is always a real identity (DR-13); no `null` and no thrown `PermanentDocumentError` cross the port. An unread outcome therefore carries its version identity into `countFailure`, and a permanent outcome carries it into the `heldBack` record. Keep it small; tickets 10 and 11 implement it.
- `plan(state, listing, run)`: removals (rules 1, 2), refs (rules 3, 4, 9), cursor decision (rule 10), `partial` (rule 11). All pure. The rules are numbered as in spec 2.6.
- `classify(doc, stored)`: held back reasons `not-utf8` (raised by the reader), `metadata-malformed`, `metadata-over-budget` (use `checkBudget`); the write gate per object (rule 5); withdrawal (rule 7: a held-back new version of a stored document yields a metadata-only operation with `markDeprecated`).
- `countFailure(state, key, v, run)` (rule 8): once per run id, hold at 3 with `unread-3-runs`, success resets, a failed listing changes nothing.
- `retryHeldBack(state, run)` (rule 9): the `unread-3-runs` records whose `run` differs from `run` become refs; a success releases; a failure keeps the record, sets its `run`, and produces no alarm event.
- `operationsFor(change)` returns the ordered object operations of 1 document (spec 2.7 write order): removal body then metadata; deprecated new version metadata then body; otherwise body then metadata; unchanged objects skipped.
- No 1 MB check anywhere.

Failing tests first, 1 per `must` row it touches (RQ-18, RQ-19, RQ-24 to RQ-28, RQ-32, RQ-33, RQ-35, RQ-36, RQ-45, RQ-48):
- a key missing from a finished **inventory** is removed; from a paused or failed listing, never;
- a removal and a ref never share a key; a removal clears `heldBack`, `failures`, `refetch`;
- a deterministic hold whose `v` equals the listed blob id is not read; a different blob id is read;
- **delta keeps records (DR-14):** after a delta that does not name key K, K's `failures` and `heldBack` records stay; they go only on an explicit removal or a successful read;
- **inventory drops records:** a record whose key a finished inventory does not report is dropped; with the scope unreadable it stays;
- **compare ref is never skipped (DR-13):** failure in 3 runs, hold back (`v` = `commit:<sha>`), then a new commit fixes the file and the compare names it: the ref is read and the record released. The same for a `not-utf8` hold fixed by a new commit through compare. A `commit:` value never equals a listed blob id;
- an empty or unknown `v` never matches any listed identity;
- **combined (a):** a key held back as `unread-3-runs` that a compare names and that is also due for retry is exactly 1 ref and is read once; when that read fails the record stays `unread-3-runs` with its `run` updated, no alarm event is produced, and the import is not made incomplete;
- **combined (b):** a key that a delta names as removed (deleted file or rename old path) and that is also due for retry is a removal: no ref, and its `heldBack`, `failures` and `docs` records go;
- the planner takes the `v` of an `unread` and a `permanent` outcome from the result, never invents one (a result with an empty `v` is rejected by the type or a test);
- the held-back retry: due once per run id, success releases, failure keeps the record and writes no alarm event, and it does not make the import incomplete;
- the body and the metadata file are gated apart: a new version with the same body writes only the metadata file (RQ-20);
- the failure count: run A counts 1, run A again counts nothing, run B counts 2, run C holds back with `unread-3-runs`; success resets; a failed listing changes nothing;
- the cursor moves only when no ref is unread; held-back documents do not block it;
- write order for the 3 cases; a withdrawn stored document gets a metadata-only operation with `deprecated: true`, and a readable version turns it off;
- metadata over 921 bytes (920, 921, 922, multi-byte title) and over 30 keys held back; identifiers dropped by `fit` never hold a document back.

## Done when
- [ ] The failing tests exist, failed for the right reason, and pass.
- [ ] `plan.ts` and `scope-adapter.ts` import no AWS SDK (layering test).
- [ ] Hand mutation checks: (a) remove a key on a paused listing; (b) count a failure twice in 1 run; (c) move the cursor with an unread ref; (d) swap the write order for a deprecated version; (e) drop records after a delta; (f) skip a compare ref because of a held-back record. Each makes a test fail. Record them in Comments.
- [ ] Coverage of the 2 files at least 90 % lines and branches.
- [ ] Green checkpoint with test counts.

## Test seam
Pure functions with plain objects.

## Comments
