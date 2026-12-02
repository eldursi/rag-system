"""The shared ingestion engine: one sync loop for every source.

Adapter contract. A source is an adapter (``SourceAdapter`` below) with 2 operations:

1. ``list_scope_resumable`` - given the stored sync state, report which documents of 1 project
   or space to fetch (``Changes.refs``) and which object keys the source proved still exist
   (``Changes.seen_keys``). It MUST raise rather than return a partial listing: a key missing from
   ``seen_keys`` is marked removed.
2. ``fetch(ref)`` - read one document and return it rendered (body, metadata file, exact-index
   identifiers), or ``None`` when it could not be read. An unread document keeps its stored
   object and makes the run incomplete, so the workflow withholds the Last complete sync (F3).

Engine owns. SHA-gated writes of bodies and metadata files (unchanged bytes are never rewritten,
I1), exact-index rows (each document has its own row per identifier),
removal markers, completeness, and the sync state, which it encodes in 1 format for every source
(``encode_state``, ``decode_state``). It starts no KB ingestion job and writes no source record:
the IngestSource machine starts the job, and ``common.lock`` is the only writer of the lock and the
Last complete sync.

Failure policy. Transient HTTP errors are retried inside the source clients (``common.retry``); a
document that still fails makes ``fetch`` return ``None`` (unread). A permanent failure (not
UTF-8) makes ``fetch`` raise ``PermanentDocumentError``; the engine raises it itself, before any
write, for a body over 1 MB and for a metadata file that is malformed or over the KB metadata budget
(``check_document``, ``metadata.check_budget``). The engine
holds back the document (``SyncState.held_back``, keyed by the change token in
``Changes.versions``), keeps its stored object, logs one ``RAG_INGEST_HELD_BACK`` line, and skips
``fetch`` while that token is unchanged. A held-back document does not make the run incomplete.
When it has a stored object, that object is an older version the source has replaced: the engine
sets ``deprecated: true`` in its stored metadata file, so the retrieval filter drops it, and
deletes its exact rows. Nothing is ever marked removed because it could not be read.

Stale scopes. When one scope (a GitLab project or Confluence space) cannot be listed, the adapter
raises ``ScopeUnreadable``. The engine keeps that scope's stored keys and stored cursor, records it
in ``SyncState.stale`` with its last good sync, logs one ``RAG_INGEST_PROJECT_STALE`` line, and
still reports the run complete; the batch result counts it, so the commit records ``partial = true``.
When every scope is stale, ExportSource reports a source outage.

Confirmed deletions. A stored key that a listed scope no longer reports (a GitLab compare
``deleted`` or rename, a path missing from a walked tree, a Confluence page id missing from every
configured space) is marked removed in the run's first checkpoint, even when another document of that
scope is unread: completeness withholds the cursor and the last complete sync, never a confirmed removal marker.

Change-only. An adapter lists only what changed since the stored sync state. A key in
``seen_keys`` but not in ``refs`` keeps its stored entry (and its held-back record), so nothing is
fetched for it. ``StateEntry.version`` holds the source's change token (GitLab blob id, Confluence
page version). Per scope
(a key prefix ending in "/") the adapter reports a cursor in ``Changes.cursors``; the engine stores
it only when no document under that prefix was left unread. The state is written only when its
encoded bytes change (I1).

Scopes and checkpoints. ``export_scope`` exports a bounded part of 1 scope (1 project or space) under
its checkpoint claim (spec 3.1, 9.1); each scope has its own checkpoint. Inside a scope it saves the
checkpoint every ``checkpoint_every`` fetched documents, so a call that stops (the time margin, a crash,
a Lambda timeout) keeps every saved document and the next call resumes from there; the scope keeps its
old cursor until it ends. Before every write it calls ``assert_owner``, which raises when the source
lock changed hands, so nothing is written after that. A scope that left the allowlist is removed by
``common.cleanup_removed_scopes``. ``time.monotonic`` is not read here; the worker's time margin
(``common.scope_worker``) decides when a call stops.
"""
from __future__ import annotations

import hashlib
import json
import logging
from dataclasses import dataclass, field, replace
from datetime import datetime, timezone
from typing import Callable, Mapping, Protocol
from urllib.parse import quote

from . import metadata
from .retry import WaitRequired

log = logging.getLogger(__name__)

METADATA_SUFFIX = ".metadata.json"
MAX_DOCUMENT_BYTES = 1024 * 1024  # a larger document is held back
BODY_OVER_CAP = "over 1 MB"  # the hold-back reason for a larger body
HELD_BACK_LOG_EVENT = "RAG_INGEST_HELD_BACK"  # matched by the exporter's metric filter
STALE_LOG_EVENT = "RAG_INGEST_PROJECT_STALE"  # matched by the exporter's metric filter
SCOPE_DONE_LOG_EVENT = "RAG_INGEST_SCOPE_DONE"  # 1 line per scope call (common.scope_worker)
# Save the sync state after every 200 fetched documents in a scope. A timeout can lose at most
# the documents fetched since the last save.
CHECKPOINT_EVERY_DOCUMENTS = 200
STATE_VERSION = 1


class PermanentDocumentError(Exception):
    """A document that fails the same way until it changes. ``fetch`` raises it; the engine
    holds back the document instead of retrying it every run."""

    def __init__(self, reason: str, scope: str, path: str, version: str = "") -> None:
        super().__init__(f"{scope}/{path}: {reason}")
        # ``version`` is the change token read with the document (a GitLab blob id), used when the
        # listing did not report one (a compare lists paths only).
        self.reason, self.scope, self.path, self.version = reason, scope, path, version


def readable_text(raw: bytes, scope: str, path: str, version: str = "") -> str:
    """Decode one document, or raise ``PermanentDocumentError`` (over 1 MB, or not UTF-8)."""
    if len(raw) > MAX_DOCUMENT_BYTES:
        raise PermanentDocumentError(BODY_OVER_CAP, scope, path, version)
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        raise PermanentDocumentError("not UTF-8", scope, path, version) from None


def check_document(doc: "Document") -> None:
    """Raise ``PermanentDocumentError`` for a body over 1 MB, or a metadata file that is malformed or
    over the budget (``metadata.check_budget``), whatever the source."""
    reason = BODY_OVER_CAP if len(doc.body.encode("utf-8")) > MAX_DOCUMENT_BYTES else metadata.check_budget(doc.metadata_json)
    if reason is not None:
        raise PermanentDocumentError(reason, doc.scope, doc.path, doc.version)


@dataclass(frozen=True)
class Identifier:
    """A deterministic exact-lookup key, written to the DynamoDB exact index."""

    kind: str
    value: str

    @property
    def key(self) -> str:
        # Composite key - MUST match DynamoExactLookup.identifierKey in
        # src/implementations/dynamo/dynamo-exact-lookup.ts (`${kind}#${value}`).
        return f"{self.kind}#{self.value}"


@dataclass(frozen=True)
class Document:
    """One fetched document, rendered and ready to write."""

    key: str  # object key of the body; also the document's key in the sync state
    body: str  # Markdown (GitLab) or HTML (Confluence) text; encoded as UTF-8 when written
    metadata_json: str  # serialized ``<key>.metadata.json``
    identifiers: tuple[Identifier, ...] = ()  # exact-index rows this document claims
    exact_eligible: bool = True  # False drops its identifiers (deprecated or empty content)
    origin: object = None  # the adapter's own record, handed to the exact index to build a row
    version: str = ""  # the source's change token, kept in the sync state
    label: str = ""  # the source's own name for the document, kept in the sync state
    parent: str = ""  # the source's parent of the document (Confluence parent page id), kept in the sync state
    scope: str = ""  # GitLab project or Confluence space, for a held-back document
    path: str = ""  # GitLab file path or Confluence page id, for a held-back document


@dataclass(frozen=True)
class Changes:
    """What ``list_scope`` found. ``refs`` maps an object key to what ``fetch`` needs."""

    refs: Mapping[str, object]
    seen_keys: frozenset[str]
    # The source's change token per ref, known before fetching (GitLab blob id, Confluence page
    # version). A held-back document whose token is unchanged is not fetched again.
    versions: Mapping[str, str] = field(default_factory=dict)
    # Projects or spaces that could not be listed after retries: scope -> reason. Only the engine
    # sets it (``_list_resumable``), with each one's stored keys in ``seen_keys``.
    stale_scopes: Mapping[str, str] = field(default_factory=dict)
    # The source's new cursor per scope key prefix. Kept at its prior value while a document under
    # that prefix is unread. A scope absent here loses its stored cursor.
    cursors: Mapping[str, Mapping[str, str]] = field(default_factory=dict)


@dataclass(frozen=True)
class StateEntry:
    """The stored state of one document: its write-gate SHAs, change token and indexed identifiers."""

    key: str
    body_sha: str
    metadata_sha: str
    version: str = ""
    identifiers: tuple[Identifier, ...] = ()  # only the identifiers actually indexed
    label: str = ""
    parent: str = ""


@dataclass(frozen=True)
class HeldBack:
    """A document that failed permanently at ``version`` (blob id or page version)."""

    key: str
    version: str
    reason: str
    scope: str  # GitLab project or Confluence space
    path: str  # GitLab file path or Confluence page id

    def to_json(self) -> dict:
        return {"version": self.version, "reason": self.reason, "scope": self.scope, "path": self.path}

    @classmethod
    def from_json(cls, key: str, raw: object) -> "HeldBack":
        """Raises ValueError on a malformed record, so state decoding refuses the request."""
        fields = ("version", "reason", "scope", "path")
        if not isinstance(raw, dict) or any(not isinstance(raw.get(f), str) for f in fields):
            raise ValueError(f"invalid held-back record for {key}")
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
        """Raises ValueError on a malformed record, so state decoding refuses the request."""
        if not isinstance(raw, dict) or any(not isinstance(raw.get(f), str) for f in ("reason", "lastGoodSync")):
            raise ValueError(f"invalid stale record for {scope}")
        return cls(scope, raw["reason"], raw["lastGoodSync"])


def stored_keys_under(state: "SyncState", prefixes) -> frozenset[str]:
    """The stored document and held-back record keys under any of ``prefixes``: what an adapter keeps for
    a stale or unchanged project or space. Each prefix ends with "/", so ``team/a/`` never matches
    ``team/ab/``."""
    return frozenset(k for k in (*state.entries, *state.held_back) if any(k.startswith(p) for p in prefixes))


@dataclass
class SyncState:
    """What the last run left: per-document entries, held-back documents, stale scopes and cursors."""

    entries: dict[str, StateEntry] = field(default_factory=dict)
    held_back: dict[str, HeldBack] = field(default_factory=dict)
    stale: dict[str, StaleScope] = field(default_factory=dict)  # scope -> stale record
    cursors: dict[str, dict[str, str]] = field(default_factory=dict)  # scope key prefix -> cursor


class SourceAdapter(Protocol):
    name: str  # equals SOURCE_NAME and the lock key suffix
    state_prefix: str  # the source's checkpoint folder (scopes/ below it), outside every indexed prefix
    key_prefix: str  # every object key of the source starts with it, for example "gitlab/"
    scopes: tuple[str, ...]  # the allowlisted projects or spaces (ADR-0010)
    cursor_fields: tuple[str, ...]  # the non-empty string fields of every stored cursor
    optional_cursor_fields: tuple[str, ...]  # string fields a stored cursor may also hold
    identifier_kinds: frozenset[str]  # the exact-index identifier kinds the source may store

    def scope_prefix(self, scope: str) -> str:
        """The key prefix of a scope's documents, ending in "/"; also its cursor key."""
        ...

    def list_scope_resumable(self, state: SyncState, scope: str, listing: dict | None, should_stop):
        """List 1 project or space. Raises ``ScopeUnreadable`` when it cannot be listed; the engine
        then keeps that scope's stored keys and cursor and records it as stale."""
        ...

    def fetch(self, ref: object) -> Document | None: ...


class ObjectStore(Protocol):
    def get(self, key: str) -> bytes | None: ...

    def put(self, key: str, body: bytes) -> None: ...

    def delete(self, key: str) -> None:
        """Idempotent: deleting a missing key is not an error (a removal marker that runs again)."""
        ...


class ExactIndex(Protocol):
    def put_identifier(self, identifier: Identifier, document_key: str, origin: object) -> None: ...

    def delete_identifier(self, identifier: Identifier, document_key: str) -> None: ...


class StateCorruptError(RuntimeError):
    """Stored sync state that cannot safely drive removal markers or exact-row ownership: the run
    stops before it asks the source anything (the request is refused)."""


class ScopeUnreadable(Exception):
    """A source client could not read one project or space after retries. The adapter lets it
    propagate; ``export_scope`` keeps the scope and marks it stale."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def encode_state(state: SyncState) -> bytes:
    """The persisted sync state, the same layout for every source. Sorted, compact JSON, so the
    same state gives the same bytes (I1). The held-back and stale records are absent when empty."""
    payload: dict = {
        "version": STATE_VERSION,
        "entries": {
            e.key: {
                "body_sha": e.body_sha,
                "metadata_sha": e.metadata_sha,
                "version": e.version,
                "label": e.label,
                "parent": e.parent,
                "identifiers": [{"kind": i.kind, "value": i.value} for i in e.identifiers],
            }
            for e in state.entries.values()
        },
        "cursors": {prefix: dict(cursor) for prefix, cursor in state.cursors.items()},
    }
    if state.held_back:
        payload["held_back"] = {key: q.to_json() for key, q in state.held_back.items()}
    if state.stale:
        payload["stale"] = {scope: s.to_json() for scope, s in state.stale.items()}
    return json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")


def decode_state(adapter: SourceAdapter, raw: bytes | None) -> SyncState:
    """Read what ``encode_state`` wrote; ``None`` is a first run. Anything else that does not
    parse (another format version, a key outside the source's prefix, a malformed record) raises
    ``StateCorruptError``: treating it as empty would forget what to mark removed and which exact
    rows the source owns. To start again, delete the state object once."""
    if raw is None:
        return SyncState()
    try:
        payload = json.loads(raw.decode("utf-8"))
        if not isinstance(payload, dict) or payload.get("version") != STATE_VERSION:
            raise ValueError("unsupported shape or version")
        if "quarantined" in payload:
            # An older release stored the held-back documents under this name. Reading the state
            # without them would lose the record, so refuse it: delete the state object once.
            raise ValueError("the held-back documents are stored under the old name 'quarantined'")
        entries = {key: _entry(adapter, key, e) for key, e in _object(payload, "entries").items()}
        cursors = {prefix: _cursor(adapter, prefix, c) for prefix, c in _object(payload, "cursors").items()}
        raw_held_back = _object(payload, "held_back")
        if any(not key.startswith(adapter.key_prefix) for key in raw_held_back):
            raise ValueError("a held-back key is outside the source prefix")
        held_back = {key: HeldBack.from_json(key, q) for key, q in raw_held_back.items()}
        stale = {scope: StaleScope.from_json(scope, s) for scope, s in _object(payload, "stale").items()}
    except (ValueError, UnicodeDecodeError) as exc:
        raise StateCorruptError(
            f"{adapter.name} sync state is corrupt ({exc}); refusing to sync"
        ) from exc
    return SyncState(entries=entries, held_back=held_back, stale=stale, cursors=cursors)


def _object(payload: dict, name: str) -> dict:
    value = payload.get(name, {})
    if not isinstance(value, dict):
        raise ValueError(f"{name} is not an object")
    return value


def _strings(record: object, fields, non_empty: bool) -> bool:
    """``record`` is a dict whose ``fields`` are all strings (and not empty when ``non_empty``)."""
    return isinstance(record, dict) and all(
        isinstance(record.get(f), str) and (bool(record[f]) or not non_empty) for f in fields
    )


def _entry(adapter: SourceAdapter, key: str, raw: object) -> StateEntry:
    if not key.startswith(adapter.key_prefix):
        raise ValueError(f"entry {key} is outside the source prefix")
    if not _strings(raw, ("body_sha", "metadata_sha"), True) or not _strings(raw, ("version", "label", "parent"), False):
        raise ValueError(f"entry {key} is missing a string field")
    return StateEntry(
        key=key, body_sha=raw["body_sha"], metadata_sha=raw["metadata_sha"], version=raw["version"],
        identifiers=_identifiers(adapter, raw.get("identifiers")), label=raw["label"], parent=raw["parent"],
    )


def _identifiers(adapter: SourceAdapter, raw: object) -> tuple[Identifier, ...]:
    if not isinstance(raw, list) or any(
        not _strings(i, ("kind", "value"), True) or i["kind"] not in adapter.identifier_kinds for i in raw
    ):
        raise ValueError("invalid identifier list")
    return tuple(Identifier(i["kind"], i["value"]) for i in raw)


def _cursor(adapter: SourceAdapter, prefix: str, raw: object) -> dict[str, str]:
    if not prefix.startswith(adapter.key_prefix) or not prefix.endswith("/"):
        raise ValueError(f"cursor {prefix} is not a scope prefix of the source")
    optional = set(raw) & set(adapter.optional_cursor_fields) if isinstance(raw, dict) else set()
    if (
        not _strings(raw, adapter.cursor_fields, True)
        or not _strings(raw, optional, False)
        or set(raw) - set(adapter.cursor_fields) - optional
    ):
        raise ValueError(f"cursor {prefix} has an invalid field")
    return dict(raw)


EXACT_MARKER = "exact:"


def exact_marker(identifier: Identifier, document_key: str) -> str:
    """An in-flight claim entry for 1 exact row (spec 9.1): repair deletes that row."""
    return EXACT_MARKER + json.dumps([identifier.kind, identifier.value, document_key], separators=(",", ":"))


def parse_exact_marker(marker: str) -> tuple[Identifier, str]:
    kind, value, document_key = json.loads(marker[len(EXACT_MARKER):])
    return Identifier(kind, value), document_key


def metadata_key(key: str) -> str:
    # Bedrock S3 connector convention: metadata file is "<object-key>.metadata.json".
    return key + METADATA_SUFFIX


def content_type_for(key: str) -> str:
    """Every key the engine writes is a Markdown or HTML body, a JSON metadata file or the JSON sync state."""
    if key.endswith(".md"):
        return "text/markdown; charset=utf-8"
    if key.endswith(".html"):
        return "text/html; charset=utf-8"
    if key.endswith(".json"):
        return "application/json"
    raise ValueError(f"no content type for {key}: the engine writes only .md, .html and .json objects")


def content_sha(text: str) -> str:
    """sha256 hex of the UTF-8 bytes: the I1 write gate for bodies and metadata files."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


@dataclass(frozen=True)
class DocPlan:
    """The write decision for one fetched document (I1: write only bytes that changed)."""

    document: Document
    body_sha: str
    metadata_sha: str
    write_body: bool
    write_metadata: bool
    indexed_identifiers: tuple[Identifier, ...] = ()

    @property
    def unchanged(self) -> bool:
        return not (self.write_body or self.write_metadata)


@dataclass(frozen=True)
class SyncPlan:
    """Everything one run writes or deletes, decided before any mutation (``plan_checkpoint``)."""

    docs: tuple[DocPlan, ...]
    removal_markers: tuple[StateEntry, ...]
    identifier_puts: tuple[tuple[Identifier, Document], ...]
    identifier_deletes: tuple[tuple[Identifier, str], ...]


def _plan_sync(documents, prior: SyncState, seen_keys) -> SyncPlan:
    """Decide what to write, which exact rows to put or delete, and what to mark removed."""
    by_key: dict[str, DocPlan] = {}
    for doc in documents:
        body_sha, metadata_sha = content_sha(doc.body), content_sha(doc.metadata_json)
        entry = prior.entries.get(doc.key)
        by_key[doc.key] = DocPlan(
            document=doc,
            body_sha=body_sha,
            metadata_sha=metadata_sha,
            write_body=entry is None or entry.body_sha != body_sha,
            write_metadata=entry is None or entry.metadata_sha != metadata_sha,
        )
    puts, deletes = _plan_identifiers(documents, by_key, prior, seen_keys)
    removal_markers = tuple(e for k, e in prior.entries.items() if k not in seen_keys)
    return SyncPlan(tuple(by_key.values()), removal_markers, puts, deletes)


def _plan_identifiers(documents, by_key, prior: SyncState, seen_keys):
    """Plan each document's rows without reading another document's identifiers."""
    puts = []
    deletes = []
    for doc in documents:
        plan = by_key[doc.key]
        desired = doc.identifiers if doc.exact_eligible else ()
        old = prior.entries.get(doc.key)
        previous = old.identifiers if old else ()
        by_key[doc.key] = replace(plan, indexed_identifiers=desired)
        puts.extend((ident, doc) for ident in desired if ident not in previous or not plan.unchanged)
        deletes.extend((ident, doc.key) for ident in previous if ident not in desired)
    for key, entry in prior.entries.items():
        if key not in seen_keys:
            deletes.extend((ident, key) for ident in entry.identifiers)
    return tuple(puts), tuple(deletes)


@dataclass(frozen=True)
class CheckpointPlan:
    """What one checkpoint writes and keeps, decided before any write (``plan_checkpoint``)."""

    sync: SyncPlan
    seen: frozenset[str]  # keys that still exist: never marked removed
    held: frozenset[str]  # unread or not fetched yet: their scope keeps its prior cursor
    held_back: dict[str, HeldBack]  # the held-back records the next state keeps
    withdraw: tuple[str, ...]  # stored documents whose newer version is held back, sorted


def plan_checkpoint(
    *, prior: SyncState, documents, changes: Changes, unread, pending,
    held_back: Mapping[str, HeldBack], superseded,
) -> CheckpointPlan:
    """Pure: plan 1 checkpoint of a run against the state saved last (``prior``).

    ``documents`` were fetched since the last checkpoint; ``unread`` fetched as None; ``pending``
    are refs not fetched yet; ``held_back`` is every held-back record so far; ``superseded`` the
    keys held back since the last checkpoint. Seen rules: a key the adapter saw, an unread or pending
    key, and a held-back record the adapter listed, saw, or that sits in a stale scope are seen;
    every other stored key is marked removed and every other held-back record is dropped. A
    superseded key that is stored and seen is withdrawn (``deprecated`` metadata, no exact rows)."""
    held = frozenset(unread) | frozenset(pending)
    in_stale_scope = {k for k, q in held_back.items() if q.scope in changes.stale_scopes}
    seen = frozenset(changes.seen_keys | held | (
        set(held_back) & (set(changes.refs) | changes.seen_keys | in_stale_scope)
    ))
    return CheckpointPlan(
        sync=_plan_sync(list(documents), prior, seen),
        seen=seen,
        held=held,
        held_back={k: q for k, q in held_back.items() if k in seen},
        withdraw=tuple(sorted(set(superseded) & set(prior.entries) & seen)),
    )


def finish_state(
    plan: CheckpointPlan, prior: SyncState, withdrawn_shas: Mapping[str, str | None],
    stale: Mapping[str, StaleScope], cursors: Mapping[str, Mapping[str, str]],
    prior_cursors: Mapping[str, dict[str, str]],
) -> SyncState:
    """Pure: the full state saved after a checkpoint.

    Entries: each fetched document's new entry; a seen but unfetched document keeps its stored
    entry; a key marked removed is dropped. A withdrawn key keeps its entry with no identifiers and
    no claims, and the metadata SHA in ``withdrawn_shas`` (None: no metadata file stored, the old SHA
    stays). Cursors: a scope's new cursor from ``cursors``, unless a held key is under its prefix:
    then its cursor from the run start (``prior_cursors``), or none."""
    entries: dict[str, StateEntry] = {}
    for d in plan.sync.docs:
        doc = d.document
        entries[doc.key] = StateEntry(
            doc.key, d.body_sha, d.metadata_sha, doc.version, d.indexed_identifiers, doc.label, doc.parent
        )
    for key in plan.seen:
        if key not in entries and key in prior.entries:
            entries[key] = prior.entries[key]
    for key in plan.withdraw:
        entry = prior.entries[key]
        entries[key] = replace(
            entry, identifiers=(), metadata_sha=withdrawn_shas.get(key) or entry.metadata_sha
        )
    next_cursors: dict[str, dict[str, str]] = {}
    for prefix, cursor in cursors.items():
        if not any(k.startswith(prefix) for k in plan.held):
            next_cursors[prefix] = dict(cursor)
        elif prefix in prior_cursors:
            next_cursors[prefix] = prior_cursors[prefix]
    return SyncState(entries=entries, held_back=dict(plan.held_back), stale=dict(stale), cursors=next_cursors)


@dataclass(frozen=True)
class SyncResult:
    """The one result type for every source."""

    written: int = 0  # document bodies (re)written
    marked_removed: int = 0
    export_complete: bool = True
    incomplete: int = 0  # listed documents left unread (kept at their stored state)
    held_back: int = 0  # documents held back after this run
    stale: int = 0  # projects or spaces that could not be listed (kept; the run stays complete)


@dataclass(frozen=True)
class ScopeResult:
    """1 scope worker call (spec 2.2): ``done``, ``more`` (time margin reached, refs still pending) or
    ``wait`` (the source asked for a wait longer than the call can sleep)."""

    status: str
    result: SyncResult
    wait_seconds: int = 0


def export_scope(adapter: SourceAdapter, store: ObjectStore, exact: ExactIndex | None,
                 scope: str, claim, assert_owner: Callable[[], None], last_sync: str = "",
                 checkpoint_every: int = CHECKPOINT_EVERY_DOCUMENTS,
                 should_stop: Callable[[], bool] = lambda: False) -> ScopeResult:
    """Export a bounded part of one scope under a conditional checkpoint claim.

    The caller must acquire the claim and complete any required repair first. Each call lists the
    scope again; the listing skips every document already saved at its listed version, and the cursor
    moves only when no ref is pending, so a scope larger than 1 call finishes over several calls.
    ``should_stop`` is asked after each checkpoint (the time margin): pending refs stay seen and
    unread, so nothing is marked removed for them. A ``WaitRequired`` from the source saves the
    documents fetched so far and returns ``wait``."""
    assert_owner()
    if scope not in adapter.scopes:
        raise ValueError(f"scope is not approved: {scope}")
    if claim.scope != scope:
        raise ValueError('claim belongs to another scope')
    raw_state = json.dumps(claim.state, sort_keys=True, separators=(',', ':')).encode('utf-8')
    prior = decode_state(adapter, raw_state)
    prefix = adapter.scope_prefix(scope)
    if (any(not key.startswith(prefix) for key in (*prior.entries, *prior.held_back))
            or any(key != prefix for key in prior.cursors)
            or any(key != scope for key in prior.stale)):
        raise ValueError('scope checkpoint contains another scope')
    key = listing_key(adapter, scope)
    raw_listing = store.get(key)
    try:
        changes, listing, listing_wait = _list_resumable(adapter, prior, scope, raw_listing, should_stop)
    except WaitRequired as wait:  # nothing written yet: the checkpoint stays as it was
        claim.finish(dict(claim.state))
        return ScopeResult("wait", _scope_result(None, prior, {}), wait.seconds)
    if changes is None:  # the listing paused (time margin or a long Retry-After): save it, process nothing yet
        _save_listing(store, key, raw_listing, listing, assert_owner)
        claim.finish(dict(claim.state))
        return ScopeResult("wait" if listing_wait else "more", _scope_result(None, prior, {}), listing_wait)
    # 1 unreadable scope is stale (D-74): it keeps everything; the run stays complete and the commit is partial.
    # Every scope stale is a source outage: ExportSource's completion fails it.
    stale = {name: _stale(adapter.name, name, reason,
                          prior.stale[name].last_good_sync if name in prior.stale else last_sync)
             for name, reason in changes.stale_scopes.items()}
    run = _Run(adapter, store, exact, changes, prior, raw_state, stale, claim, assert_owner)
    keys = list(changes.refs)
    status, wait_seconds = "done", 0
    for i in range(0, len(keys), checkpoint_every):
        chunk, done = keys[i:i + checkpoint_every], []
        try:
            run.fetch(chunk, done)
        except WaitRequired as wait:
            status, wait_seconds = "wait", wait.seconds
        run.checkpoint(done if status == "wait" else chunk)
        if status == "wait":
            break
        if run.pending and should_stop():
            status = "more"
            break
    if status == "done":
        run.checkpoint(())
        if raw_listing is not None:  # the scope is complete: its listing is spent
            assert_owner()
            store.delete(key)
    else:  # more calls follow: keep the finished listing, so they list nothing again
        _save_listing(store, key, raw_listing, listing, assert_owner)
    assert_owner()
    claim.finish(json.loads(encode_state(run.state)))
    return ScopeResult(status, _scope_result(run, run.state, stale), wait_seconds)


def listing_key(adapter, scope: str) -> str:
    """A scope's saved listing (spec 3.1 ``continuation``): beside the checkpoints, outside every indexed prefix.
    It is large (every listed file), so it is written only when a call pauses, never at each checkpoint."""
    return f"{adapter.state_prefix}listings/{quote(scope, safe='')}.json"


def _list_resumable(adapter, prior: SyncState, scope: str, raw_listing: bytes | None, should_stop):
    """Return the listing, its continuation and wait time. An unreadable scope is stale."""
    try:
        return adapter.list_scope_resumable(prior, scope, json.loads(raw_listing) if raw_listing else None, should_stop)
    except ScopeUnreadable as exc:
        prefix = adapter.scope_prefix(scope)
        return Changes(
            refs={}, seen_keys=stored_keys_under(prior, [prefix]), stale_scopes={scope: exc.reason},
            cursors={prefix: prior.cursors[prefix]} if prefix in prior.cursors else {},
        ), None, 0


def _save_listing(store, key: str, raw_listing: bytes | None, listing: dict | None, assert_owner) -> None:
    if listing is None:
        return
    encoded = json.dumps(listing, sort_keys=True, separators=(",", ":")).encode("utf-8")
    if encoded != raw_listing:  # I1
        assert_owner()
        store.put(key, encoded)


def _scope_result(run, state: SyncState, stale) -> SyncResult:
    if run is None:
        return SyncResult(export_complete=False, held_back=len(state.held_back), stale=len(state.stale))
    return SyncResult(written=run.written, marked_removed=run.marked_removed,
                      export_complete=not run.unread and not run.pending, incomplete=len(run.unread),
                      held_back=len(state.held_back), stale=len(stale))


class _Run:
    """One run's progress. Each ``checkpoint`` is a complete engine step on its own: it plans the
    documents fetched since the last one against the state saved last (``plan_checkpoint``), does
    the writes and deletes, builds the next state (``finish_state``) and saves it. Refs not fetched
    yet count as seen and unread, so nothing of theirs is marked removed and their scope keeps its
    prior cursor."""

    def __init__(self, adapter, store, exact, changes: Changes, prior: SyncState, raw_state, stale,
                 claim=None, assert_owner=lambda: None) -> None:
        self.adapter, self.store, self.exact, self.changes = adapter, store, exact, changes
        self.prior_cursors = prior.cursors
        self.state, self.raw_state, self.stale = prior, raw_state, stale
        self.claim, self.assert_owner = claim, assert_owner
        self.pending = set(changes.refs)
        self.documents: list[Document] = []
        self.unread: set[str] = set()
        self.held_back = dict(prior.held_back)
        self.superseded: set[str] = set()  # held back in this step: their stored version is withdrawn
        self.written = 0  # bodies written, for the result and the scope lines
        self.marked_removed = 0

    def fetch(self, keys, done=None) -> None:
        """Fetch ``keys``. ``done`` collects each key handled, so a ``WaitRequired`` mid-way
        checkpoints only those; the rest stay pending."""
        for key in keys:
            self._fetch_one(key)
            if done is not None:
                done.append(key)

    def _fetch_one(self, key) -> None:
        version = self.changes.versions.get(key)
        held = self.held_back.get(key)
        if held is not None and held.version == version:
            return  # failed permanently at this version: not fetched again
        try:
            doc = self.adapter.fetch(self.changes.refs[key])
            if doc is not None:
                check_document(doc)  # never write what fails or is skipped by the ingestion job
        except PermanentDocumentError as exc:
            self.held_back[key] = _hold_back(self.adapter.name, key, version or exc.version, exc)
            self.superseded.add(key)
            return
        if doc is None:
            self.unread.add(key)
        else:
            self.documents.append(doc)
            self.held_back.pop(key, None)

    def checkpoint(self, keys) -> None:
        self.pending -= set(keys)
        plan = plan_checkpoint(
            prior=self.state, documents=self.documents, changes=self.changes, unread=self.unread,
            pending=self.pending, held_back=self.held_back, superseded=self.superseded,
        )
        sync = plan.sync
        if self.exact is None and (sync.identifier_puts or sync.identifier_deletes):
            raise ValueError(f"{self.adapter.name} has exact-index work but no exact index")

        # Every step runs under the scope claim (spec 9.1): mark the step's keys in flight first.
        self.assert_owner()
        inflight = {d.document.key for d in sync.docs if d.write_body or d.write_metadata}
        inflight.update(key for _, key in sync.identifier_deletes)
        inflight.update(doc.key for _, doc in sync.identifier_puts)
        # A row put in a torn step may be listed by no stored entry: record it, so repair can delete it.
        inflight.update(exact_marker(ident, doc.key) for ident, doc in sync.identifier_puts)
        inflight.update(entry.key for entry in sync.removal_markers)
        inflight.update(plan.withdraw)
        if inflight:
            self.claim.before_write(sorted(inflight))

        for d in sync.docs:
            doc = d.document
            if d.write_body:
                self.assert_owner()
                self.store.put(doc.key, doc.body.encode("utf-8"))
                self.written += 1
            if d.write_metadata:
                self.assert_owner()
                self.store.put(metadata_key(doc.key), doc.metadata_json.encode("utf-8"))

        # Deletes never touch a key another document still owns.
        for ident, key in sync.identifier_deletes:
            self.assert_owner()
            self.exact.delete_identifier(ident, key)
        for ident, doc in sync.identifier_puts:
            self.assert_owner()
            self.exact.put_identifier(ident, doc.key, doc.origin)

        # Removal markers delete the objects only; their identifiers are already in identifier_deletes.
        for entry in sync.removal_markers:
            self.assert_owner()
            self.store.delete(entry.key)
            self.assert_owner()
            self.store.delete(metadata_key(entry.key))
        self.marked_removed += len(sync.removal_markers)

        # A stored document whose newer version is held back keeps its object, but its metadata
        # file says ``deprecated`` (the retrieval filter drops it) and its exact rows go.
        withdrawn_shas = {}
        for key in plan.withdraw:
            for ident in self.state.entries[key].identifiers:
                self.assert_owner()
                self.exact.delete_identifier(ident, key)
            self.assert_owner()
            withdrawn_shas[key] = self._mark_deprecated(key)

        state = finish_state(plan, self.state, withdrawn_shas, self.stale, self.changes.cursors, self.prior_cursors)
        encoded = encode_state(state)
        self.assert_owner()
        self.claim.checkpoint(json.loads(encoded))
        self.raw_state = encoded
        self.state, self.held_back, self.documents, self.superseded = state, plan.held_back, [], set()

    def _mark_deprecated(self, key: str) -> str | None:
        """Set ``deprecated: true`` in the stored metadata file of ``key``; return the SHA of the metadata file
        now stored, or None when there is none. Unchanged bytes are not rewritten (I1)."""
        raw = self.store.get(metadata_key(key))
        if raw is None:
            return None
        text = raw.decode("utf-8")
        marked = metadata.mark_deprecated(text)
        if marked != text:
            self.store.put(metadata_key(key), marked.encode("utf-8"))
        return content_sha(marked)


def _stale(source: str, scope: str, reason: str, last_good_sync: str) -> StaleScope:
    """Record one stale scope and write its structured log line (alarmed through OpsAlerts)."""
    log.error("%s %s", STALE_LOG_EVENT, json.dumps(
        {"source": source, "scope": scope, "reason": reason, "lastGoodSync": last_good_sync}
    ))
    return StaleScope(scope, reason, last_good_sync)


def _hold_back(source: str, key: str, version: str, exc: PermanentDocumentError) -> HeldBack:
    """Record one held-back document and write its one structured log line (alarmed through OpsAlerts)."""
    log.error("%s %s", HELD_BACK_LOG_EVENT, json.dumps(
        {"source": source, "scope": exc.scope, "path": exc.path, "reason": exc.reason}
    ))
    return HeldBack(key, version, exc.reason, exc.scope, exc.path)


def utc_iso(moment: datetime) -> str:
    """UTC ISO-8601 in whole seconds with a Z suffix. String order equals time order, which the lock
    condition expressions and the last complete sync comparison rely on. Whole seconds always: isoformat()
    drops the fraction when it is 0, and "...04Z" then sorts after "...04.123000Z"."""
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
