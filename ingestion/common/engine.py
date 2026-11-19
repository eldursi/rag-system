"""The shared ingestion engine (D-50): one sync loop for every source.

Adapter contract. A source is an adapter (``SourceAdapter`` below) with 2 operations:

1. ``list_changes(state)`` - given the stored sync state, report which documents to fetch
   (``Changes.refs``) and which object keys the source proved still exist (``Changes.seen_keys``).
   It MUST raise rather than return a partial listing (fail closed): a key missing from
   ``seen_keys`` is Tombstoned.
2. ``fetch(ref)`` - read one document and return it rendered (body, sidecar, exact-index
   identifiers), or ``None`` when it could not be read. An unread document keeps its stored
   object and makes the run incomplete, so the workflow withholds the Source Watermark (F3).

Engine owns. SHA-gated writes of bodies and sidecars (unchanged bytes are never rewritten -
invariant I1), exact-index rows (an identifier is indexed only when exactly one current document
claims it), Tombstones, completeness, saving the sync state, calling the KB trigger on every run
(the workflow-owned deploy wires a no-op, so the summary reports what the trigger did), and the
run summary returned to Step Functions. The source record (lease and Source Watermark, D-70) is
written only by ``common.lease``; ``common.handler`` takes the lease before the engine runs.

Failure policy (D-61, D-74). Transient HTTP errors are retried inside the source clients by
``common.retry``; a document that still fails makes ``fetch`` return ``None`` (unread). A permanent
failure (not UTF-8, over 1 MB) makes ``fetch`` raise ``PermanentDocumentError``; a sidecar over the
KB metadata budget (``check_sidecar_cap``) raises it in the engine before any write. The engine
quarantines the document (``SyncState.quarantined``, keyed by the change token in
``Changes.versions``), keeps its stored object, logs one ``RAG_INGEST_QUARANTINE`` line, and skips
``fetch`` while that token is unchanged. A quarantined document does not make the run incomplete.
When the quarantined document has a stored object, that object is an older version the source
has replaced (D-101): the engine sets ``deprecated: true`` in its stored sidecar, so the retrieval
filter drops it, and deletes its exact rows; the next readable version is written as usual.
Nothing is ever Tombstoned because it could not be read. When one GitLab project or Confluence
space cannot be listed, the adapter reports it in ``Changes.stale_scopes`` and puts its stored
keys in ``seen_keys``; the engine records it in ``SyncState.stale`` with its last good sync, logs
one ``RAG_INGEST_PROJECT_STALE`` line, and still reports the run complete (``export_summary``
reports ``stale``, so the commit records ``partial = true``). When every scope is stale the
adapter raises ``SourceUnavailable`` (``fail_closed_when_every_scope_is_stale``).

Confirmed deletions (D-101). A deletion the source confirmed - a stored key that a listed scope
no longer reports (a GitLab compare ``deleted`` or rename, a path missing from a walked tree, a
Confluence page id missing from every configured space) - is Tombstoned in the run's first
checkpoint, even when the run is incomplete for that scope (another document unread, a time-budget
stop): completeness withholds the cursor and the watermark, never a confirmed Tombstone. Only a
stale scope, which could not be listed, keeps its keys.

Change-only (D-77). An adapter lists only what changed since the stored sync state. A key in
``seen_keys`` but not in ``refs`` keeps its stored entry (and its quarantine), so nothing is
fetched for it. ``StateEntry.version`` holds the source's change token (GitLab blob id, Confluence
page version) and ``StateEntry.parent`` the Confluence parent page. Per scope (a key prefix ending
in "/") the adapter reports a cursor in ``Changes.cursors``; the engine stores it only when no
document under that prefix was left unread. The state is written only when its encoded bytes
change (I1). Each adapter encodes its own persisted format and reads only that format (an older one
fails closed, D-127); the quarantine and stale records share one encoding (``encode_side_records``).

Run budget (D-96). The engine fetches, writes and saves the state 1 scope at a time, so a run that
stops (a crash, a Lambda timeout) keeps every completed scope's entries and cursor, and the next
run resumes from them. Each step plans only that scope's documents against the state saved last;
refs not fetched yet count as seen and unread. Given ``remaining_ms`` (the Lambda's remaining
time), no new scope starts with less than ``reserve_ms`` left: the run reports the scopes not
reached (``SyncResult.scopes_not_reached``), logs one ``RAG_INGEST_BUDGET_STOP`` line and is
incomplete, so the workflow withholds the watermark.

Batches (design 69 v5.3, slice 69b; used by the ``exportBatch`` action, not wired before 69e).
``export_batch`` exports only the scopes of 1 batch: it lists each of them, keeps the stored keys,
cursors and stale records of every other allowlisted scope, and Tombstones the keys of a scope in no
allowlist entry. Inside a scope it saves the state every ``CHECKPOINT_EVERY_DOCUMENTS`` fetched
documents, so a timeout loses at most that many; the scope keeps its old cursor until it ends.
Before the first read and before every checkpoint it calls ``assert_owner``, which raises when the
source lock changed hands, so nothing is written after that. It reads no clock to decide anything:
``time.monotonic`` only measures the ``RAG_INGEST_SCOPE_DONE`` line.
"""
from __future__ import annotations

import hashlib
import json
import logging
import time
from dataclasses import dataclass, field, replace
from datetime import datetime, timezone
from typing import Callable, Mapping, Protocol

from common.metadata import typed_attributes

log = logging.getLogger(__name__)

SIDECAR_SUFFIX = ".metadata.json"
MAX_DOCUMENT_BYTES = 1024 * 1024  # a larger document is quarantined (ticket 06)
QUARANTINE_LOG_EVENT = "RAG_INGEST_QUARANTINE"  # matched by the exporter's metric filter
STALE_LOG_EVENT = "RAG_INGEST_PROJECT_STALE"  # matched by the exporter's metric filter (ticket 07)
BUDGET_STOP_LOG_EVENT = "RAG_INGEST_BUDGET_STOP"  # matched by the exporter's metric filter (D-96)
BUDGET_RESERVE_MS = 90_000  # no new scope starts with less Lambda time left than this (D-96)
SCOPE_DONE_LOG_EVENT = "RAG_INGEST_SCOPE_DONE"  # 1 line per scope of a batch: real calls per scope (design 69)
# Design 69 v5.3 section 8: a batch saves the Sync State every 200 fetched documents inside a scope.
# At 80 calls a minute, 200 GitLab documents take 150 s: the most a timeout can lose.
CHECKPOINT_EVERY_DOCUMENTS = 200
# D-25 as amended: a Bedrock KB on S3 Vectors caps custom metadata per vector; over it, the whole
# ingestion job fails. The budget keeps a margin for what Bedrock adds per vector (D-61 amendment).
KB_METADATA_CAP_BYTES = 1024
KB_METADATA_CAP_KEYS = 35
SIDECAR_MAX_BYTES = KB_METADATA_CAP_BYTES * 9 // 10  # 921: 10% margin
SIDECAR_MAX_KEYS = KB_METADATA_CAP_KEYS - 5  # 30
SIDECAR_OVER_CAP = "sidecar-over-cap"


class PermanentDocumentError(Exception):
    """A document that fails the same way until it changes. ``fetch`` raises it; the engine
    quarantines the document instead of retrying it every run."""

    def __init__(self, reason: str, scope: str, path: str, version: str = "") -> None:
        super().__init__(f"{scope}/{path}: {reason}")
        # ``version`` is the change token read with the document (a GitLab blob id), used when the
        # listing did not report one (a compare lists paths only).
        self.reason, self.scope, self.path, self.version = reason, scope, path, version


def readable_text(raw: bytes, scope: str, path: str, version: str = "") -> str:
    """Decode one document, or raise ``PermanentDocumentError`` (over 1 MB, or not UTF-8)."""
    if len(raw) > MAX_DOCUMENT_BYTES:
        raise PermanentDocumentError("over 1 MB", scope, path, version)
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        raise PermanentDocumentError("not UTF-8", scope, path, version) from None


def check_sidecar_cap(doc: "Document") -> None:
    """Raise ``PermanentDocumentError`` when the sidecar is over the budget. Bytes are the whole
    sidecar as written (UTF-8), an upper bound on its ``metadataAttributes``; keys are counted in
    ``metadataAttributes``."""
    raw = json.loads(doc.sidecar)
    keys = len(raw.get("metadataAttributes", {})) if isinstance(raw, dict) else 0
    if len(doc.sidecar.encode("utf-8")) > SIDECAR_MAX_BYTES or keys > SIDECAR_MAX_KEYS:
        raise PermanentDocumentError(SIDECAR_OVER_CAP, doc.scope, doc.path, doc.version)


@dataclass(frozen=True)
class Identifier:
    """A deterministic exact-lookup key, written to the DynamoDB exact index."""

    kind: str
    value: str

    @property
    def key(self) -> str:
        # Composite key - MUST match DynamoExactLookup.identifierKey in
        # src/adapters/dynamo/dynamo-exact-lookup.ts (`${kind}#${value}`).
        return f"{self.kind}#{self.value}"


@dataclass(frozen=True)
class Document:
    """One fetched document, rendered and ready to write."""

    key: str  # object key of the body; also the document's key in the sync state
    body: str  # Markdown text; encoded as UTF-8 when written
    sidecar: str  # serialized ``<key>.metadata.json``
    identifiers: tuple[Identifier, ...] = ()  # exact-index rows this document claims
    exact_eligible: bool = True  # False drops its identifiers (deprecated or empty evidence)
    origin: object = None  # the adapter's own record, handed to the exact index to build a row
    version: str = ""  # the source's change token, kept in the sync state
    label: str = ""  # the source's own name for the document, kept in the sync state
    parent: str = ""  # the source's parent of the document (Confluence parent page id), kept in the sync state
    scope: str = ""  # GitLab project or Confluence space, for a quarantine record
    path: str = ""  # GitLab file path or Confluence page id, for a quarantine record


@dataclass(frozen=True)
class Changes:
    """What ``list_changes`` found. ``refs`` maps an object key to what ``fetch`` needs."""

    refs: Mapping[str, object]
    seen_keys: frozenset[str]
    # The source's change token per ref, known before fetching (GitLab blob id, Confluence page
    # version). A quarantined document whose token is unchanged is not fetched again.
    versions: Mapping[str, str] = field(default_factory=dict)
    # Projects or spaces that could not be listed after retries: scope -> reason (ticket 07). The
    # adapter MUST also put each one's stored keys in ``seen_keys``, so nothing in it is Tombstoned.
    stale_scopes: Mapping[str, str] = field(default_factory=dict)
    # The source's new cursor per scope key prefix (ticket 18). Kept at its prior value while a
    # document under that prefix is unread. A scope absent here loses its stored cursor.
    cursors: Mapping[str, Mapping[str, str]] = field(default_factory=dict)


@dataclass(frozen=True)
class StateEntry:
    """The stored state of one document: its write-gate SHAs, change token and indexed identifiers."""

    key: str
    body_sha: str
    sidecar_sha: str
    version: str = ""
    identifiers: tuple[Identifier, ...] = ()  # only the identifiers actually indexed
    label: str = ""
    parent: str = ""


@dataclass(frozen=True)
class Quarantine:
    """A document that failed permanently at ``version`` (blob id or page version)."""

    key: str
    version: str
    reason: str
    scope: str  # GitLab project or Confluence space
    path: str  # GitLab file path or Confluence page id

    def to_json(self) -> dict:
        return {"version": self.version, "reason": self.reason, "scope": self.scope, "path": self.path}

    @classmethod
    def from_json(cls, key: str, raw: object) -> "Quarantine":
        """Raises ValueError on a malformed record, so state decoding fails closed."""
        fields = ("version", "reason", "scope", "path")
        if not isinstance(raw, dict) or any(not isinstance(raw.get(f), str) for f in fields):
            raise ValueError(f"invalid quarantine record for {key}")
        return cls(key, *(raw[f] for f in fields))


@dataclass(frozen=True)
class StaleScope:
    """A project or space that could not be listed; its documents are kept as they were."""

    scope: str  # GitLab project or Confluence space
    reason: str
    last_good_sync: str  # UTC ISO snapshot time of the last good sync; "" when unknown

    def to_json(self) -> dict:
        return {"reason": self.reason, "lastGoodSync": self.last_good_sync}

    @classmethod
    def from_json(cls, scope: str, raw: object) -> "StaleScope":
        """Raises ValueError on a malformed record, so state decoding fails closed."""
        if not isinstance(raw, dict) or any(not isinstance(raw.get(f), str) for f in ("reason", "lastGoodSync")):
            raise ValueError(f"invalid stale record for {scope}")
        return cls(scope, raw["reason"], raw["lastGoodSync"])


def stored_keys_under(state: "SyncState", prefixes) -> frozenset[str]:
    """The stored document and quarantine keys under any of ``prefixes``: what an adapter keeps for
    a stale or unchanged project or space (tickets 07, 18). Each prefix ends with "/", so
    ``team/a/`` never matches ``team/ab/``."""
    return frozenset(k for k in (*state.entries, *state.quarantined) if any(k.startswith(p) for p in prefixes))


@dataclass
class SyncState:
    """What the last run left: per-document entries, quarantines, stale scopes and cursors."""

    entries: dict[str, StateEntry] = field(default_factory=dict)
    quarantined: dict[str, Quarantine] = field(default_factory=dict)
    stale: dict[str, StaleScope] = field(default_factory=dict)  # scope -> stale record (ticket 07)
    cursors: dict[str, dict[str, str]] = field(default_factory=dict)  # scope key prefix -> cursor (ticket 18)


class SourceAdapter(Protocol):
    name: str  # equals SOURCE_NAME and the lease key suffix
    state_key: str  # where the adapter's sync state object lives
    scopes: tuple[str, ...]  # the allowlisted projects or spaces (ADR-0010)

    def scope_prefix(self, scope: str) -> str:
        """The key prefix of a scope's documents, ending in "/"; also its cursor key."""
        ...

    def decode_state(self, raw: bytes | None) -> SyncState:
        """Parse stored state; None is a first run. MUST raise on corrupt state (fail closed)."""
        ...

    def encode_state(self, state: SyncState) -> bytes: ...

    def list_changes(self, state: SyncState, scopes: tuple[str, ...] | None = None) -> Changes:
        """List ``scopes`` (all when None). Only a full listing applies
        ``fail_closed_when_every_scope_is_stale``; ``export_batch`` applies it to its batch."""
        ...

    def fetch(self, ref: object) -> Document | None: ...


class ObjectStore(Protocol):
    def get(self, key: str) -> bytes | None: ...

    def put(self, key: str, body: bytes) -> None: ...

    def delete(self, key: str) -> None:
        """Idempotent: deleting a missing key is not an error (Tombstone re-runs)."""
        ...


class ExactIndex(Protocol):
    def put_identifier(self, identifier: Identifier, origin: object) -> None: ...

    def delete_identifier(self, identifier: Identifier) -> None: ...


class KbSync(Protocol):
    def start_ingest(self) -> bool:
        """Start the KB's incremental sync. True only when this call started a job: False for
        the no-op the workflow-owned deploy wires, and for a job already running."""
        ...


class StateCorruptError(RuntimeError):
    """Stored sync state that cannot safely drive Tombstones or exact-row ownership: the run
    stops before it asks the source anything (fail closed)."""


class SourceUnavailable(RuntimeError):
    """No scope of a source could be listed: an outage, not one broken scope. Nothing is
    Tombstoned (D-74)."""


def fail_closed_when_every_scope_is_stale(scopes, stale: Mapping[str, str]) -> None:
    """Raise ``SourceUnavailable`` when every configured scope (project or space) is stale."""
    if scopes and len(stale) == len(scopes):
        raise SourceUnavailable(f"cannot list any allowlisted scope: {dict(stale)}")


def encode_side_records(state: SyncState) -> dict:
    """The quarantine and stale records to persist. Each is absent when empty, so a state with
    neither keeps the bytes it had before they existed (I1)."""
    out: dict = {}
    if state.quarantined:
        out["quarantined"] = {key: q.to_json() for key, q in state.quarantined.items()}
    if state.stale:
        out["stale"] = {scope: s.to_json() for scope, s in state.stale.items()}
    return out


def decode_side_records(payload: dict, key_prefix: str) -> tuple[dict[str, Quarantine], dict[str, StaleScope]]:
    """Read what ``encode_side_records`` wrote. Raises ValueError on a malformed record or a
    quarantine key outside the source's prefix, so state decoding fails closed."""
    raw_quarantined, raw_stale = payload.get("quarantined", {}), payload.get("stale", {})
    if not isinstance(raw_quarantined, dict) or not isinstance(raw_stale, dict):
        raise ValueError("quarantined or stale is not an object")
    if any(not key.startswith(key_prefix) for key in raw_quarantined):
        raise ValueError("quarantined key is outside the source prefix")
    quarantined = {key: Quarantine.from_json(key, raw) for key, raw in raw_quarantined.items()}
    stale = {scope: StaleScope.from_json(scope, raw) for scope, raw in raw_stale.items()}
    return quarantined, stale


def sidecar_key(key: str) -> str:
    # Bedrock S3 connector convention: metadata sidecar is "<object-key>.metadata.json".
    return key + SIDECAR_SUFFIX


def content_type_for(key: str) -> str:
    """Every key the engine writes is a Markdown or HTML body, a JSON sidecar or the JSON sync state."""
    if key.endswith(".md"):
        return "text/markdown; charset=utf-8"
    if key.endswith(".html"):
        return "text/html; charset=utf-8"
    if key.endswith(".json"):
        return "application/json"
    raise ValueError(f"no content type for {key}: the engine writes only .md, .html and .json objects")


def content_sha(text: str) -> str:
    """sha256 hex of the UTF-8 bytes: the I1 write gate for bodies and sidecars."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class DocPlan:
    """The write decision for one fetched document (I1: write only bytes that changed)."""

    document: Document
    body_sha: str
    sidecar_sha: str
    write_body: bool
    write_sidecar: bool
    indexed_identifiers: tuple[Identifier, ...] = ()

    @property
    def unchanged(self) -> bool:
        return not (self.write_body or self.write_sidecar)


@dataclass(frozen=True)
class SyncPlan:
    """Everything one run writes or deletes, decided before any mutation (``plan_sync``)."""

    docs: tuple[DocPlan, ...]
    tombstones: tuple[StateEntry, ...]
    identifier_puts: tuple[tuple[Identifier, Document], ...]
    identifier_deletes: tuple[Identifier, ...]
    conflicts: int  # identifiers dropped because more than one owner claimed them


def plan_sync(documents: list[Document], prior: SyncState, seen_keys: frozenset[str]) -> SyncPlan:
    """Pure: decide what to write, which exact rows to put or delete, and what to Tombstone."""
    by_key: dict[str, DocPlan] = {}
    for doc in documents:
        body_sha, sidecar_sha = content_sha(doc.body), content_sha(doc.sidecar)
        entry = prior.entries.get(doc.key)
        by_key[doc.key] = DocPlan(
            document=doc,
            body_sha=body_sha,
            sidecar_sha=sidecar_sha,
            write_body=entry is None or entry.body_sha != body_sha,
            write_sidecar=entry is None or entry.sidecar_sha != sidecar_sha,
        )
    puts, deletes, conflicts = _plan_identifiers(documents, by_key, prior, seen_keys)
    tombstones = tuple(e for k, e in prior.entries.items() if k not in seen_keys)
    return SyncPlan(tuple(by_key.values()), tombstones, puts, deletes, conflicts)


def _plan_identifiers(documents, by_key, prior: SyncState, seen_keys):
    """Global exact-index plan. An identifier is indexed iff exactly ONE current owner claims it.

    Owners are fetched documents PLUS documents that still exist but were not fetched this run;
    their stored identifiers are untouchable (``preserved``). A claim on a preserved identifier,
    or a claim by more than one fetched document, is a conflict: not indexed, existing row left.
    Puts are diffed (new identifier or changed owner).
    Deletes remove stored identifiers nobody claims any more, never a preserved one."""
    prior_keys: set[str] = set()
    preserved: set[str] = set()
    for key, entry in prior.entries.items():
        for ident in entry.identifiers:
            prior_keys.add(ident.key)
            if key in seen_keys and key not in by_key:
                preserved.add(ident.key)

    claimants: dict[str, list[tuple[Identifier, Document]]] = {}
    for doc in documents:
        if not doc.exact_eligible:
            continue
        for ident in doc.identifiers:
            claimants.setdefault(ident.key, []).append((ident, doc))

    desired: dict[str, tuple[Identifier, Document]] = {}
    conflicts = 0
    for ident_key, owners in claimants.items():
        if ident_key in preserved or len(owners) > 1:
            conflicts += 1
            continue
        desired[ident_key] = owners[0]

    indexed: dict[str, list[Identifier]] = {}
    for ident, doc in desired.values():
        indexed.setdefault(doc.key, []).append(ident)
    for key, plan in by_key.items():
        by_key[key] = DocPlan(
            plan.document, plan.body_sha, plan.sidecar_sha, plan.write_body, plan.write_sidecar,
            tuple(indexed.get(key, ())),
        )

    puts = tuple(
        (ident, doc)
        for ident_key, (ident, doc) in desired.items()
        if ident_key not in prior_keys or not by_key[doc.key].unchanged
    )
    delete_keys = (prior_keys - set(desired)) - preserved
    deletes: list[Identifier] = []
    for entry in prior.entries.values():
        for ident in entry.identifiers:
            if ident.key in delete_keys and ident not in deletes:
                deletes.append(ident)
    return puts, tuple(deletes), conflicts


def next_state(plan: SyncPlan, prior: SyncState, seen_keys: frozenset[str]) -> SyncState:
    """New state for every fetched document; seen-but-unfetched documents keep their stored
    state (so they are not Tombstoned next run); Tombstoned ones are dropped."""
    entries: dict[str, StateEntry] = {}
    for d in plan.docs:
        doc = d.document
        entries[doc.key] = StateEntry(
            doc.key, d.body_sha, d.sidecar_sha, doc.version, d.indexed_identifiers, doc.label, doc.parent
        )
    for key in seen_keys:
        if key not in entries and key in prior.entries:
            entries[key] = prior.entries[key]
    return SyncState(entries=entries)


@dataclass(frozen=True)
class SyncResult:
    """The one result type for every source."""

    written: int = 0  # document bodies (re)written
    sidecars_written: int = 0
    tombstoned: int = 0
    unchanged: int = 0  # I1: documents skipped because both body and sidecar were identical
    identifiers_written: int = 0
    identifiers_removed: int = 0
    conflicts: int = 0
    ingest_triggered: bool = False
    export_complete: bool = True
    incomplete: int = 0  # listed documents left unread (kept at their stored state)
    quarantined: int = 0  # documents in quarantine after this run
    stale: int = 0  # projects or spaces that could not be listed (kept; the run stays complete)
    scopes_not_reached: tuple[str, ...] = ()  # scope key prefixes left for the next run (D-96)


def run_sync(
    adapter: SourceAdapter,
    store: ObjectStore,
    exact: ExactIndex | None,
    kb: KbSync,
    last_sync: str = "",
    remaining_ms: Callable[[], int] | None = None,
    reserve_ms: int = BUDGET_RESERVE_MS,
) -> SyncResult:
    """List, then per scope fetch, plan, write and save state; trigger ingestion. Mutations happen
    before each state save, so a mid-run failure leaves state behind reality and the next run
    re-applies the same idempotent puts and deletes. ``exact`` may be None only for a source with no
    identifiers: identifier work without an exact index raises before any write. ``last_sync`` is
    the last committed snapshot time, recorded for a scope that goes stale. ``remaining_ms`` is the
    Lambda's remaining time (D-96): no new scope starts with less than ``reserve_ms`` left."""
    # Validate stored state before asking the source anything: corrupt state must leave every
    # external system alone, because it decides Tombstones and exact-row ownership.
    raw_state = store.get(adapter.state_key)
    prior = adapter.decode_state(raw_state)
    changes = adapter.list_changes(prior)
    stale = {
        scope: _stale(adapter.name, scope, reason, prior.stale[scope].last_good_sync if scope in prior.stale else last_sync)
        for scope, reason in changes.stale_scopes.items()
    }

    run = _Run(adapter, store, exact, changes, prior, raw_state, stale)
    groups = _scope_groups(changes)
    not_reached: tuple[str, ...] = ()
    for i, (prefix, keys) in enumerate(groups):
        if remaining_ms is not None and remaining_ms() < reserve_ms:
            not_reached = tuple(p for p, _ in groups[i:])
            log.warning("%s %s", BUDGET_STOP_LOG_EVENT, json.dumps(
                {"source": adapter.name, "scopesLeft": list(not_reached), "reserveMs": reserve_ms}
            ))
            break
        run.fetch(keys)
        run.checkpoint(keys)
    if not groups or not_reached:
        run.checkpoint(())  # Tombstones and cursors of scopes with nothing to fetch

    triggered = kb.start_ingest()

    t = run.totals
    return SyncResult(
        written=t["written"],
        sidecars_written=t["sidecars"],
        tombstoned=t["tombstoned"],
        unchanged=t["unchanged"],
        identifiers_written=t["puts"],
        identifiers_removed=t["deletes"],
        conflicts=t["conflicts"],
        ingest_triggered=triggered,
        export_complete=not run.unread and not not_reached,
        incomplete=len(run.unread),
        quarantined=len(run.state.quarantined),
        stale=len(stale),
        scopes_not_reached=not_reached,
    )


def export_batch(
    adapter: SourceAdapter,
    store: ObjectStore,
    exact: ExactIndex | None,
    scopes: tuple[str, ...],
    assert_owner: Callable[[], None],
    last_sync: str = "",
    meter: Callable[[], tuple[int, int]] = lambda: (0, 0),
    checkpoint_every: int = CHECKPOINT_EVERY_DOCUMENTS,
) -> SyncResult:
    """Export 1 batch of scopes (design 69 v5.3, sections 7 and 8). ``assert_owner`` raises when
    this run no longer holds the source lock; it runs before the first read and before every
    checkpoint, so nothing is written after the lock changed hands. ``meter`` returns the source
    requests and HTTP 429 answers so far, for the ``RAG_INGEST_SCOPE_DONE`` lines. No KB job is
    started: the IngestAll machine starts it."""
    assert_owner()
    raw_state = store.get(adapter.state_key)
    prior = adapter.decode_state(raw_state)

    # Each scope is listed on its own, so its requests count in its own line.
    listed: list[tuple[str, Changes, tuple[int, int], float]] = []
    for scope in scopes:
        before, started = meter(), time.monotonic()
        listed.append((scope, adapter.list_changes(prior, (scope,)), before, started))
    new_stale = {s: r for _, c, _, _ in listed for s, r in c.stale_scopes.items()}
    fail_closed_when_every_scope_is_stale(scopes, new_stale)

    # The batch scope filter: the other allowlisted scopes keep their stored keys, cursors and
    # stale records. A stored key in no allowlisted scope is not seen, so it is Tombstoned.
    others = [adapter.scope_prefix(s) for s in adapter.scopes if s not in scopes]
    changes = Changes(
        refs={k: v for _, c, _, _ in listed for k, v in c.refs.items()},
        seen_keys=frozenset().union(*(c.seen_keys for _, c, _, _ in listed), stored_keys_under(prior, others)),
        versions={k: v for _, c, _, _ in listed for k, v in c.versions.items()},
        stale_scopes=new_stale,
        cursors={**{p: prior.cursors[p] for p in others if p in prior.cursors},
                 **{p: v for _, c, _, _ in listed for p, v in c.cursors.items()}},
    )
    stale = {s: prior.stale[s] for s in adapter.scopes if s not in scopes and s in prior.stale}
    stale.update({
        s: _stale(adapter.name, s, r, prior.stale[s].last_good_sync if s in prior.stale else last_sync)
        for s, r in new_stale.items()
    })

    run = _Run(adapter, store, exact, changes, prior, raw_state, stale)
    for scope, scope_changes, before, started in listed:
        totals = dict(run.totals)
        keys = list(scope_changes.refs)
        for i in range(0, len(keys), checkpoint_every):
            chunk = keys[i:i + checkpoint_every]
            run.fetch(chunk)
            assert_owner()
            run.checkpoint(chunk)
        calls, http429 = (now - then for now, then in zip(meter(), before))
        log.info("%s %s", SCOPE_DONE_LOG_EVENT, json.dumps({
            "source": adapter.name, "scope": scope, "ms": round((time.monotonic() - started) * 1000),
            "calls": calls, "http429": http429, "fetched": len(keys),
            "written": run.totals["written"] - totals["written"],
            "tombstoned": run.totals["tombstoned"] - totals["tombstoned"],
        }))
    assert_owner()
    run.checkpoint(())  # Tombstones and cursors when no scope had a document to fetch

    prefixes = [adapter.scope_prefix(s) for s in scopes]
    return SyncResult(
        written=run.totals["written"],
        tombstoned=run.totals["tombstoned"],
        export_complete=not run.unread,
        incomplete=len(run.unread),
        quarantined=sum(1 for k in run.state.quarantined if any(k.startswith(p) for p in prefixes)),
        stale=len(new_stale),
    )


def _scope_groups(changes: Changes) -> list[tuple[str, list[str]]]:
    """The refs to fetch, grouped by scope (the cursor prefix that holds them), in listing order.
    A ref under no cursor prefix goes in a last group, ``*``. Scopes with nothing to fetch are
    left out: they are complete as listed."""
    prefixes = sorted(changes.cursors, key=len, reverse=True)  # the longest prefix wins
    groups: dict[str, list[str]] = {p: [] for p in changes.cursors}
    groups["*"] = []
    for key in changes.refs:
        groups[next((p for p in prefixes if key.startswith(p)), "*")].append(key)
    return [(p, keys) for p, keys in groups.items() if keys]


class _Run:
    """One run's progress. Each ``checkpoint`` is a complete engine step on its own: it plans the
    documents fetched since the last one against the state saved last, writes, and saves the state
    (D-96). Refs not fetched yet count as seen and unread, so nothing of theirs is Tombstoned and
    their scope keeps its prior cursor."""

    def __init__(self, adapter, store, exact, changes: Changes, prior: SyncState, raw_state, stale) -> None:
        self.adapter, self.store, self.exact, self.changes = adapter, store, exact, changes
        self.prior_cursors = prior.cursors
        self.state, self.raw_state, self.stale = prior, raw_state, stale
        self.pending = set(changes.refs)
        self.documents: list[Document] = []
        self.unread: set[str] = set()
        self.quarantined = dict(prior.quarantined)
        self.superseded: set[str] = set()  # quarantined in this step: their stored version is withdrawn (D-101)
        self.totals = dict.fromkeys(("written", "sidecars", "unchanged", "puts", "deletes", "conflicts", "tombstoned"), 0)

    def fetch(self, keys) -> None:
        for key in keys:
            version = self.changes.versions.get(key)
            held = self.quarantined.get(key)
            if held is not None and held.version == version:
                continue  # failed permanently at this version: not fetched again
            try:
                doc = self.adapter.fetch(self.changes.refs[key])
                if doc is not None:
                    check_sidecar_cap(doc)  # never write a sidecar that fails the ingestion job
            except PermanentDocumentError as exc:
                self.quarantined[key] = _quarantine(self.adapter.name, key, version or exc.version, exc)
                self.superseded.add(key)
                continue
            if doc is None:
                self.unread.add(key)
            else:
                self.documents.append(doc)
                self.quarantined.pop(key, None)

    def checkpoint(self, keys) -> None:
        self.pending -= set(keys)
        changes, held = self.changes, self.unread | self.pending
        # An unread or quarantined document is never Tombstoned, whatever the adapter listed. A
        # quarantine the adapter saw unchanged, or in a stale scope, is kept too.
        in_stale_scope = {k for k, q in self.quarantined.items() if q.scope in changes.stale_scopes}
        seen = changes.seen_keys | held | (
            set(self.quarantined) & (set(changes.refs) | changes.seen_keys | in_stale_scope)
        )
        self.quarantined = {k: q for k, q in self.quarantined.items() if k in seen}
        plan = plan_sync(self.documents, self.state, seen)
        if self.exact is None and (plan.identifier_puts or plan.identifier_deletes):
            raise ValueError(f"{self.adapter.name} has exact-index work but no exact index")

        t = self.totals
        for d in plan.docs:
            doc = d.document
            if d.write_body:
                self.store.put(doc.key, doc.body.encode("utf-8"))
                t["written"] += 1
            if d.write_sidecar:
                self.store.put(sidecar_key(doc.key), doc.sidecar.encode("utf-8"))
                t["sidecars"] += 1
            if d.unchanged:
                t["unchanged"] += 1

        # Deletes never touch a key another document still owns.
        for ident in plan.identifier_deletes:
            self.exact.delete_identifier(ident)
        for ident, doc in plan.identifier_puts:
            self.exact.put_identifier(ident, doc.origin)

        # Tombstones delete the objects only; their identifiers are already in identifier_deletes.
        for entry in plan.tombstones:
            self.store.delete(entry.key)
            self.store.delete(sidecar_key(entry.key))
        t["puts"] += len(plan.identifier_puts)
        t["deletes"] += len(plan.identifier_deletes)
        t["conflicts"] += plan.conflicts
        t["tombstoned"] += len(plan.tombstones)

        # D-101: a stored document whose newer version is quarantined keeps its object (D-61), but
        # its sidecar says ``deprecated`` (the retrieval filter drops it) and its exact rows go.
        withdrawn = {}
        for key in sorted(self.superseded & set(self.state.entries) & seen):
            entry = self.state.entries[key]
            for ident in entry.identifiers:
                self.exact.delete_identifier(ident)
            t["deletes"] += len(entry.identifiers)
            sha = self._mark_deprecated(key)
            withdrawn[key] = replace(entry, identifiers=(), sidecar_sha=sha or entry.sidecar_sha)
        self.superseded = set()

        state = next_state(plan, self.state, seen)
        state.entries.update(withdrawn)
        state.quarantined = self.quarantined
        state.stale = self.stale
        state.cursors = _cursors(changes.cursors, self.prior_cursors, held)
        encoded = self.adapter.encode_state(state)
        if encoded != self.raw_state:  # I1: an unchanged run rewrites nothing, not even the state
            self.store.put(self.adapter.state_key, encoded)
            self.raw_state = encoded
        self.state, self.documents = state, []

    def _mark_deprecated(self, key: str) -> str | None:
        """Set ``deprecated: true`` in the stored sidecar of ``key``; return the SHA of the sidecar
        now stored, or None when there is none. Unchanged bytes are not rewritten (I1)."""
        raw = self.store.get(sidecar_key(key))
        if raw is None:
            return None
        text = raw.decode("utf-8")
        sidecar = json.loads(text)
        sidecar.setdefault("metadataAttributes", {})["deprecated"] = typed_attributes({"deprecated": True})["deprecated"]
        marked = json.dumps(sidecar, sort_keys=True, separators=(",", ":"))  # as ``serialize_sidecar``
        if marked != text:
            self.store.put(sidecar_key(key), marked.encode("utf-8"))
            self.totals["sidecars"] += 1
        return content_sha(marked)


def _cursors(new: Mapping[str, Mapping[str, str]], prior: Mapping[str, dict[str, str]], unread) -> dict[str, dict[str, str]]:
    """A scope's new cursor, unless a document under it is unread: then its prior cursor, if any."""
    out: dict[str, dict[str, str]] = {}
    for prefix, cursor in new.items():
        if not any(k.startswith(prefix) for k in unread):
            out[prefix] = dict(cursor)
        elif prefix in prior:
            out[prefix] = prior[prefix]
    return out


def _stale(source: str, scope: str, reason: str, last_good_sync: str) -> StaleScope:
    """Record one stale scope and write its structured log line (alarmed through OpsAlerts)."""
    log.error("%s %s", STALE_LOG_EVENT, json.dumps(
        {"source": source, "scope": scope, "reason": reason, "lastGoodSync": last_good_sync}
    ))
    return StaleScope(scope, reason, last_good_sync)


def _quarantine(source: str, key: str, version: str, exc: PermanentDocumentError) -> Quarantine:
    """Record one quarantine and write its one structured log line (alarmed through OpsAlerts)."""
    log.error("%s %s", QUARANTINE_LOG_EVENT, json.dumps(
        {"source": source, "scope": exc.scope, "path": exc.path, "reason": exc.reason}
    ))
    return Quarantine(key, version, exc.reason, exc.scope, exc.path)


def utc_iso(moment: datetime) -> str:
    """UTC ISO-8601 in whole seconds with a Z suffix. String order equals time order, which the lease
    condition expressions and the watermark comparison rely on. Whole seconds always: isoformat()
    drops the fraction when it is 0, and "...04Z" then sorts after "...04.123000Z"."""
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def snapshot_captured_at(now: datetime | None = None) -> str:
    """UTC source-listing start marker retained until the matching KB job verifies it."""
    return utc_iso(now or datetime.now(timezone.utc))


def export_summary(result: SyncResult, captured_at: str) -> dict:
    """The run summary returned to Step Functions. ``exportComplete`` gates the commit (F3) and
    ``sourceLocked`` the conflict branch; the snapshot marker is reported even when incomplete,
    because the gate, not a missing field, withholds the watermark."""
    return {
        "written": result.written,
        "sidecars_written": result.sidecars_written,
        "tombstoned": result.tombstoned,
        "unchanged": result.unchanged,
        "identifiers_written": result.identifiers_written,
        "identifiers_removed": result.identifiers_removed,
        "conflicts": result.conflicts,
        "ingest_triggered": result.ingest_triggered,
        "sourceLocked": False,
        "exportComplete": result.export_complete,
        "incomplete": result.incomplete,
        "quarantined": result.quarantined,
        "stale": result.stale,
        "incompleteReason": _incomplete_reason(result),
        "scopesNotReached": list(result.scopes_not_reached),
        "snapshotCapturedAt": captured_at,
    }


def _incomplete_reason(result: SyncResult) -> str:
    """Why ``exportComplete`` is false, for the operator reading the NotifyIncomplete message."""
    if result.export_complete:
        return ""
    return "time budget" if result.scopes_not_reached else "unread documents"
