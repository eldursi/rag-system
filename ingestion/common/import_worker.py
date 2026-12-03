"""Import one bounded batch under source ownership and a conditional checkpoint claim."""
from __future__ import annotations

import json
import logging
from datetime import datetime, timedelta, timezone

from . import engine
from .lock import DRAINING_ATTR, OWNER_ATTR, LockLost
from .checkpoint_claim import claim_checkpoint, expired_claim

log = logging.getLogger()

# The worker stops at a checkpoint once less than this is left of the Lambda call.
TIME_MARGIN_MS = 120_000
# Documents per checkpoint: small, so 1 step fits inside the time margin at the source rate.
CHECKPOINT_EVERY = 25
CLAIM_MARGIN = timedelta(seconds=60)


def import_batch(event, context, source, wiring, lock, checkpoints, *, now=None, last_sync="", retry=None) -> dict:
    """``retry``: the call's policy, read only for the log line (requests, HTTP 429s, rate headers)."""
    project_or_space, owner = event.get("projectOrSpace"), event.get("owner")
    if event.get("source") != source:
        raise ValueError(f"event source {event.get('source')!r} is not this Lambda's SOURCE_NAME {source!r}")
    if not isinstance(owner, str) or not owner.startswith("import#"):
        raise ValueError("a project_or_space call needs the import owner")
    adapter = wiring.adapter
    if project_or_space not in adapter.projects_or_spaces:
        raise ValueError(f"project_or_space is not configured for import: {project_or_space!r}")

    clock_now = (lambda: now) if now is not None else (lambda: datetime.now(timezone.utc))

    def assert_owner() -> None:
        held = lock.holder(source)
        if held.get(OWNER_ATTR) != owner:
            raise LockLost(f"{owner} does not hold the {source} lock; writing nothing more")
        if held.get("lockExpiresAt", "") <= engine.utc_iso(clock_now()):
            raise LockLost(f"{owner} has expired; writing nothing more")
        if held.get(DRAINING_ATTR):  # ImportSource failed and drains before its release (spec 9.2)
            raise LockLost(f"{owner}'s {source} import is draining; writing nothing more")

    assert_owner()  # before the claim: a unreadable call never writes even the checkpoint
    clock = now or datetime.now(timezone.utc)
    expires = engine.utc_iso(clock + timedelta(milliseconds=context.get_remaining_time_in_millis()) + CLAIM_MARGIN)

    claim = claim_checkpoint(checkpoints, project_or_space, context.aws_request_id, expires,
                             stopped=expired_claim(checkpoints, project_or_space, clock))
    if claim.needs_repair:
        claim.repair(repairer(adapter, wiring.store, claim, assert_owner))

    result = engine.import_batch(
        adapter, wiring.store, project_or_space, claim, assert_owner, last_sync=last_sync,
        checkpoint_every=CHECKPOINT_EVERY,
        should_stop=lambda: context.get_remaining_time_in_millis() <= TIME_MARGIN_MS,
    )
    sync = result.result
    if result.status == "more":
        out = {"status": "more"}
    elif result.status == "wait":
        out = {"status": "retry", "retryAfterSeconds": result.wait_seconds}
    elif sync.unreadable:
        out = {"status": "failed", "error": "ListingUnavailable"}
    elif not sync.import_complete:
        out = {"status": "failed", "error": "DocumentReadFailed"}
    else:
        out = {"status": "complete", "partial": sync.excluded > 0}
    log.info("%s %s", engine.IMPORT_BATCH_LOG_EVENT, json.dumps({
        "source": source, "projectOrSpace": project_or_space, **out, "written": sync.written, "marked_removed": sync.marked_removed,
        "unread": sync.incomplete, "excludedDocuments": sync.excluded, "unreadableProjectsOrSpaces": sync.unreadable,
        **({"calls": retry.calls, "http429": retry.http429, "rateRemaining": retry.rate_remaining} if retry else {}),
    }))
    return out


def repairer(adapter, store, claim, assert_owner):
    """Repair 1 pair a stopped writer left in flight (9.1.3): delete the body and its metadata file,
    and drop the entry. The next listing then sees no stored version and
    fetches the document again, so the pair is rewritten without the SHA gate."""
    raw = json.dumps(claim.state, sort_keys=True, separators=(",", ":")).encode("utf-8")
    engine.decode_checkpoint(adapter, raw)

    def repair(key: str) -> None:
        assert_owner()
        store.delete(key)
        store.delete(engine.metadata_key(key))
        claim.state.get("entries", {}).pop(key, None)

    return repair
