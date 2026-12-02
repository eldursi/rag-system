"""The exporter side of the sync protocol.

The ExportAll machine invokes the exporter Lambda with an ``action`` (IngestSource uses ``sync_ingest``). The shapes are pinned by ``contracts/sync-protocol.contract.json``, which ships in the
package root as ``sync-protocol.contract.json`` (``PROTOCOL_FILE``); the TypeScript ExportAll bound
reads the same file. Every action first checks the event ``source`` against ``SOURCE_NAME``.

- ``acquire {owner, source, plan}``: take this run's lock on ``lock#<source>`` (owner
  ``export#<run>``; a retry by the same owner succeeds). Held by another owner: raises
  ``SourceBusy`` and logs 1 ``RAG_SYNC_SOURCE_SKIPPED`` line. With ``plan: true`` it also returns the
  batch plan (``plan_batches``).
- ``exportBatch {owner, source, index, scopes}``: export 1 batch (``engine.export_batch``) with a
  request rate limit at the contract rate. Raises ``ScopeNotAllowed`` for a name outside the bundled
  allowlist and ``LockLost`` when the lock is not this run's. Returns ``batch_result``.
- ``summarise {owner, source, startedAt, batches}``: turns the batch results into 1 outcome and settles the
  export: an outcome that is not ingested (``interrupted``, ``failed``) releases the lock (ADR-0022).
- ``release``: ``common.lock.settle_source``.

Nothing here reads a clock to decide anything.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime
from pathlib import Path

from . import engine
from .allowlist import PACKAGE_ROOT
from .engine import utc_iso
from .lock import EXPIRES_ATTR, OWNER_ATTR, DynamoSourceLock, LockLost, SourceLocked, settle_source
from .retry import RetryPolicy

log = logging.getLogger(__name__)

PROTOCOL_FILE = "sync-protocol.contract.json"
SKIPPED_LOG_EVENT = "RAG_SYNC_SOURCE_SKIPPED"


class ScopeNotAllowed(Exception):
    """``exportBatch`` got a scope name outside this exporter's bundled allowlist (ADR-0010)."""


def load_protocol(base_dir: Path | None = None) -> dict:
    """The contract, from the package root (the Lambda) or ``base_dir`` (tests: ``contracts/``)."""
    return json.loads(((base_dir or PACKAGE_ROOT) / PROTOCOL_FILE).read_text("utf-8"))


def plan_batches(scopes, known, plan: dict, source: str) -> list[dict]:
    """The batch plan of 1 run and 1 source. New scopes first, then ``known``
    ones (the Sync State holds their cursor), each in sorted order. A batch closes when the next
    scope would pass the budget; a scope heavier than the budget is a batch of its own. No cap."""
    numbers = plan["sources"][source]
    budget = plan["batchBudgetSeconds"] / 60 * numbers["callsPerMinute"]
    ordered = sorted(s for s in scopes if s not in known) + sorted(s for s in scopes if s in known)
    batches: list[list[str]] = []
    used = 0.0
    for scope in ordered:
        weight = numbers["knownScopeCalls"] if scope in known else numbers["newScopeCalls"]
        if not batches or used + weight > budget:
            batches.append([])
            used = 0.0
        batches[-1].append(scope)
        used += weight
    return [{"index": i, "scopes": names} for i, names in enumerate(batches)]


def batch_result(index: int, complete: bool, held_back: int, stale: int) -> dict:
    """The ``exportBatch`` result: at most 128 bytes (contract ``batchResultMaxBytes``). The other
    counts go only to the ``RAG_INGEST_SCOPE_DONE`` lines. ``killed`` is true only in the result the
    sync machine writes for a batch that timed out (``BatchTimedOut``)."""
    return {"index": index, "complete": complete, "heldBack": held_back, "stale": stale, "killed": False}


def _count(value) -> bool:
    return type(value) is int and value >= 0


def summarise(started_at, batches) -> dict:
    """1 outcome for 1 source from its batch results. Every batch complete:
    ``ok``; any incomplete: ``incomplete``; no batch, a malformed batch or a malformed
    ``startedAt``: ``failed``. ``snapshotCapturedAt`` is ``startedAt`` (the ExportAll execution
    start) through ``utc_iso``; the counts are summed (each batch counts only its scopes)."""
    try:
        started = datetime.fromisoformat(started_at)
    except (TypeError, ValueError):
        return {"outcome": "failed"}
    if started.tzinfo is None:  # Step Functions sends UTC with "Z"; a naive time has no meaning here
        return {"outcome": "failed"}
    captured = utc_iso(started)
    if not isinstance(batches, list) or not batches or not all(
        isinstance(b, dict) and _count(b.get("index")) and type(b.get("complete")) is bool
        and _count(b.get("heldBack")) and _count(b.get("stale")) and type(b.get("killed")) is bool
        for b in batches
    ):
        return {"outcome": "failed"}
    # A killed batch may have left a body without its new metadata file (ADR-0022). Do not ingest;
    # the next export rewrites the pair, because the checkpoint state is written after its objects.
    if any(b["killed"] for b in batches):
        return {"outcome": "interrupted"}
    complete = all(b["complete"] for b in batches)
    return {"outcome": "ok" if complete else "incomplete", "export": {
        "exportComplete": complete,
        "snapshotCapturedAt": captured,
        "heldBack": sum(b["heldBack"] for b in batches),
        "stale": sum(b["stale"] for b in batches),
    }}


USABLE_OUTCOMES = ("ok", "incomplete")  # the outcomes that send an ingestion request


def run_action(event: dict, env, table_factory, build, session) -> dict:
    """Dispatch 1 protocol action. ``build(session, retry)`` returns the source wiring."""
    action, source = event["action"], env.get("SOURCE_NAME", "")
    if event.get("source") != source:
        raise ValueError(f"event source {event.get('source')!r} is not this Lambda's SOURCE_NAME {source!r}")
    if action == "release":
        return settle_source(table_factory, env, event)
    if action == "summarise":
        result = summarise(event.get("startedAt"), event.get("batches"))
        if result["outcome"] not in USABLE_OUTCOMES:  # nothing will be ingested: settle the export now
            settle_source(table_factory, env, {**event, "action": "release"})
        return result
    if action not in ("acquire", "exportBatch"):
        raise ValueError(f"unknown action {action!r}")

    owner = event.get("owner")
    if not owner or not env.get("CONTROL_TABLE_NAME") or not env.get("SOURCE_LOCK_SECONDS"):
        raise ValueError(f"{action} needs the owner, CONTROL_TABLE_NAME and SOURCE_LOCK_SECONDS")
    lock = DynamoSourceLock(table_factory(env["CONTROL_TABLE_NAME"]), int(env["SOURCE_LOCK_SECONDS"]))
    protocol = load_protocol()
    if action == "acquire":
        return _acquire(lock, source, owner, event.get("plan") is True, protocol, build, session)
    return _export_batch(lock, source, owner, event, protocol, build, session)


class SourceBusy(Exception):
    """Another run holds the source lock: this run skips the source (normal, no email)."""


def _acquire(lock: DynamoSourceLock, source, owner, plan, protocol, build, session) -> dict:
    try:
        lock.acquire(source, owner)
    except SourceLocked:
        held = lock.holder(source)
        if held and OWNER_ATTR not in held:
            # A lock item that an older release wrote has no `lockOwner`, so no run can take or
            # release it. Fail loudly instead of skipping the source for ever.
            raise ValueError(
                f"lock#{source} was written with the old field names (leaseOwner); "
                f"delete that item once so the next run can take the lock"
            )
        log.info("%s %s", SKIPPED_LOG_EVENT, json.dumps(
            {"source": source, "heldBy": held.get(OWNER_ATTR, ""), "lockExpiresAt": held.get(EXPIRES_ATTR, "")}
        ))
        raise SourceBusy(f"{source} is held by {held.get(OWNER_ATTR, '')}")
    if not plan:
        return {"acquired": True}
    wiring = build(session)
    adapter = wiring.adapter
    state = engine.decode_state(adapter, wiring.store.get(adapter.state_key))
    known = {s for s in adapter.scopes if adapter.scope_prefix(s) in state.cursors}
    return {"acquired": True, "batches": plan_batches(adapter.scopes, known, protocol["plan"], source)}


def _export_batch(lock: DynamoSourceLock, source, owner, event, protocol, build, session) -> dict:
    retry = RetryPolicy(calls_per_minute=protocol["plan"]["sources"][source]["callsPerMinute"])
    wiring = build(session, retry)
    scopes = event.get("scopes")
    if not isinstance(scopes, list) or not scopes or any(s not in wiring.adapter.scopes for s in scopes):
        raise ScopeNotAllowed(f"{source} batch {event.get('index')} names a scope outside the allowlist")

    def assert_owner() -> None:
        if lock.holder(source).get(OWNER_ATTR) != owner:
            raise LockLost(f"{owner} does not hold the {source} lock; writing nothing more")

    result = engine.export_batch(
        wiring.adapter, wiring.store, wiring.exact, tuple(scopes), assert_owner,
        last_sync=lock.last_snapshot(source), meter=lambda: (retry.calls, retry.http429),
    )
    return batch_result(event.get("index"), result.export_complete, result.held_back, result.stale)
