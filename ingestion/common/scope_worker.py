"""1 scope worker call (spec 2.2, 3.1, 9.1): export a bounded part of 1 project or space.

Order: check the event, check the source lock owner, claim the scope checkpoint, repair a torn step of
a stopped writer, then ``engine.export_scope`` until the time margin. The result stays small:
``{status, outcome?, waitSeconds?, heldBack, stale}``; ``busy`` when another live call holds the claim.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timedelta, timezone

from . import engine
from .lock import DRAINING_ATTR, OWNER_ATTR, LockLost
from .scope_claim import ScopeBusy, claim_scope, expired_claim

log = logging.getLogger()

# The worker stops at a checkpoint once less than this is left of the Lambda call.
TIME_MARGIN_MS = 120_000
# Documents per checkpoint: small, so 1 step fits inside the time margin at the source rate.
CHECKPOINT_EVERY = 25
CLAIM_MARGIN = timedelta(seconds=60)


def export_one_scope(event, context, source, wiring, lock, checkpoints, *, now=None, last_sync="", retry=None) -> dict:
    """``retry``: the call's policy, read only for the log line (requests, HTTP 429s, rate headers)."""
    scope, owner = event.get("scope"), event.get("owner")
    if event.get("source") != source:
        raise ValueError(f"event source {event.get('source')!r} is not this Lambda's SOURCE_NAME {source!r}")
    if not isinstance(owner, str) or not owner.startswith("export#"):
        raise ValueError("a scope call needs the export lock owner")
    adapter = wiring.adapter
    if scope not in adapter.scopes:
        raise ValueError(f"scope is not approved: {scope!r}")

    def assert_owner() -> None:
        held = lock.holder(source)
        if held.get(OWNER_ATTR) != owner:
            raise LockLost(f"{owner} does not hold the {source} lock; writing nothing more")
        if held.get(DRAINING_ATTR):  # ExportSource failed and drains before its release (spec 9.2)
            raise LockLost(f"{owner}'s {source} export is draining; writing nothing more")

    assert_owner()  # before the claim: a stale call never writes even the checkpoint
    clock = now or datetime.now(timezone.utc)
    expires = engine.utc_iso(clock + timedelta(milliseconds=context.get_remaining_time_in_millis()) + CLAIM_MARGIN)

    try:
        claim = claim_scope(checkpoints, scope, context.aws_request_id, expires, stopped=expired_claim(checkpoints, scope, clock))
    except ScopeBusy:
        return {"status": "busy"}
    if claim.needs_repair:
        claim.repair(repairer(adapter, wiring.store, wiring.exact, claim, assert_owner))

    result = engine.export_scope(
        adapter, wiring.store, wiring.exact, scope, claim, assert_owner, last_sync=last_sync,
        checkpoint_every=CHECKPOINT_EVERY,
        should_stop=lambda: context.get_remaining_time_in_millis() <= TIME_MARGIN_MS,
    )
    sync = result.result
    out = {"status": result.status, "heldBack": sync.held_back, "stale": sync.stale}
    if result.status == "done":
        out["outcome"] = "complete" if sync.export_complete else "incomplete"  # stale counts in `stale` (D-74)
    if result.status == "wait":
        out["waitSeconds"] = result.wait_seconds
    log.info("%s %s", engine.SCOPE_DONE_LOG_EVENT, json.dumps({
        "source": source, "scope": scope, **out, "written": sync.written, "marked_removed": sync.marked_removed,
        "unread": sync.incomplete,
        **({"calls": retry.calls, "http429": retry.http429, "rateRemaining": retry.rate_remaining} if retry else {}),
    }))
    return out


def repairer(adapter, store, exact, claim, assert_owner):
    """Repair 1 pair a stopped writer left in flight (9.1.3): delete the body, its metadata file and
    the stored exact rows, and drop the entry. The next listing then sees no stored version and
    fetches the document again, so the pair is rewritten without the SHA gate."""
    raw = json.dumps(claim.state, sort_keys=True, separators=(",", ":")).encode("utf-8")
    prior = engine.decode_state(adapter, raw)

    def repair(key: str) -> None:
        assert_owner()
        if key.startswith(engine.EXACT_MARKER):
            if exact is not None:
                exact.delete_identifier(*engine.parse_exact_marker(key))
            return
        entry = prior.entries.get(key)
        if entry is not None and exact is not None:
            for ident in entry.identifiers:
                exact.delete_identifier(ident, key)
        store.delete(key)
        store.delete(engine.metadata_key(key))
        claim.state.get("entries", {}).pop(key, None)

    return repair
