> **Archived 2026-11-18 (D-110).** Historical record: an unfiled decision draft from 2026-09-23. It was never added to the decision log, and the `D-36` it proposes now names another decision. Current facts: docs/decision-log.md, `frontend/`.

# Fragment: frontend request cancellation

Proposed decision-log body and board row for the `frontend/**` abort slice on
`fix/final-review-findings`. Not filed in `docs/` — another agent owns that tree; splice these in
(renumbering `D-36` if it has been taken) rather than editing `docs/**` from here.

---

## Proposed `docs/decision-log.md` entry

### D-36 🟢 A `/query` the user can escape: deadline, cancellation, and request ordering *(2026-09-23)*

There was no `AbortSignal` anywhere in the frontend stack. Three consequences, all reachable from
a single wedged backend:

**A hung request had no end.** `RagClient.query()` awaited `fetch` with no deadline, so a `/query`
that never came back left the form disabled on "Asking…" indefinitely — in the standalone app and,
identically, in the Backstage plugin, since both consume the same `useRagQuery` hook. The only
escape was a page reload.

**An abort was indistinguishable from a dead network.** `client.ts` mapped every fetch rejection to
`{ok:false, status:0, kind:'network_error'}`. Even once something *could* stop a request, the UI
had no way to tell the user whether the connection died, whether their own Stop press worked, or
whether the client gave up waiting — three situations needing three different sentences, and only
one of them a reason to suspect the network. `kind: 'timeout'` and `kind: 'cancelled'` are now
distinct, carried from the caller through `AbortSignal.reason` (which `fetch` rejects with), and
`ragErrorMessage()` maps them to copy. Everything else passes through untouched.

**Navigating away mid-query set state on a dead tree**, and left the browser holding a socket for a
page nobody was looking at. The hook now aborts on unmount.

**The deadline is 35 s, and the number is the decision.** API Gateway's REST integration timeout is
29 s, and this API is edge-optimized — that 29 s cap cannot be raised; the server-side Lambda is
25 s ([[D-33]]). No response can arrive later than roughly 29 s plus TLS. 35 s leaves the server's
own typed error room to win the race — a user who has waited that long should be told *why* the
backend gave up, not handed a generic client timeout — while not leaving them watching a spinner
long after the server has definitively stopped. 45 s was considered and rejected: ~16 s of dead
spinner past the last moment a response could possibly arrive.

**`AbortSignal.any()` was rejected**, twice over. A composed signal reports only *that* it aborted,
never which input fired — which would throw away the timeout/cancellation distinction the copy
depends on. And its browser baseline is materially newer than `AbortSignal.timeout()`'s (Safari
17.4+ against 16+), which matters for a plugin shipping into a Backstage host on a corporate fleet
whose browser floor is not ours to choose. `setTimeout`/`clearTimeout` around an `AbortController`
costs three lines and has no baseline question at all.

**Request ordering needed a monotonic id, not a `loading` check.** Two Enter presses in the same
frame both observe `loading === false` — `setLoading(true)` has not flushed — so the component-level
guard cannot stop the second. The hook stamps each `ask()` with an id and drops any response that
is no longer the latest. The id is load-bearing *beyond* the supersede-abort: a host `fetchImpl`
(Backstage's `fetchApi`, a proxy, a polyfill) need not honour abort at all, and a stale answer
landing on a fresh one is then the only remaining failure.

Two smaller findings fell out of writing the tests. `RagClient.query()` now re-checks the signal
**after** resolving the base URL: that resolution is an async round-trip in the host that matters
most (`discoveryApi.getBaseUrl()`), and an abort landing inside that window used to still send the
request — and, with a `fetchImpl` that ignores an already-aborted signal, wait on it forever. And
`useRagFeedback` had the same unmount defect, fixed the same way (no deadline: a report that takes
a while is still worth landing, and no spinner blocks the user on it).

Shared helpers went behind the **existing `.` entry point** (`src/errors.ts`, re-exported from
`index.ts`). A new subpath export would break `npm run backstage:portability`:
`scripts/vendor-chat-core.mjs` rewrites exactly two specifiers, so a third would ship a tarball
importing a package the host cannot resolve.

Eighteen mutants, one per guard, each confirmed red and restored. Two half-guards survive **by
design**: the `mounted.current` checks cannot be killed under React 18, which made
setState-after-unmount a silent no-op. They stay because the Backstage plugin still declares
`react: ^17 || ^18` as a peer, and on 17 that call warns at every host that navigates away
mid-query. Noted in `react.ts` rather than left as unexplained untested code.

---

## Proposed `docs/PROJECT-PLAN.md` board row

| **Frontend request cancellation** | `CODE-COMPLETE` (2026-09-23) | There was no `AbortSignal` in the frontend stack: a hung `/query` left both UIs on "Asking…" with no escape, and navigating away mid-query set state on an unmounted tree. `RagQueryOptions` now carries a `signal` threaded into both `fetchImpl` calls; an abort is its own error kind, with a timeout told apart from a user cancellation so each gets its own copy. The hook hand-rolls a 35 s deadline (`AbortSignal.any()` rejected — it cannot say which input fired, and its Safari baseline is newer than `AbortSignal.timeout()`'s), aborts on unmount, and orders responses by a monotonic request id because two same-frame Enter presses both see `loading === false`. Both legs get a Stop control. 18 mutants killed. `D-36` (proposed, never filed). |
