"""The shared ingestion engine: one sync loop for every source.

Adapter contract. A source is an adapter (``SourceAdapter`` below) with 2 operations:

1. ``list_changes(state, scopes)`` - given the stored sync state, report which documents to fetch
   (``Changes.refs``) and which object keys the source proved still exist (``Changes.seen_keys``).
   It MUST raise rather than return a partial listing (the request is refused): a key missing from
   ``seen_keys`` is marked removed.
2. ``fetch(ref)`` - read one document and return it rendered (body, metadata file, exact-index
   identifiers), or ``None`` when it could not be read. An unread document keeps its stored
   object and makes the run incomplete, so the workflow withholds the Last complete sync (F3).

Engine owns. SHA-gated writes of bodies and metadata files (unchanged bytes are never rewritten,
I1), exact-index rows (an identifier is indexed only when exactly one current document claims it),
removal markers, completeness, and the sync state, which it encodes in 1 format for every source
(``encode_state``, ``decode_state``). It starts no KB ingestion job and writes no source record:
the IngestAll machine starts the job, and ``common.lock`` is the only writer of the lock and the
Last complete sync.

Failure policy. Transient HTTP errors are retried inside the source clients (``common.retry``); a
document that still fails makes ``fetch`` return ``None`` (unread). A permanent failure (not
UTF-8, over 1 MB) makes ``fetch`` raise ``PermanentDocumentError``; a metadata file over the KB
metadata budget (``check_metadata_cap``) raises it in the engine before any write. The engine
holds back the document (``SyncState.held_back``, keyed by the change token in
``Changes.versions``), keeps its stored object, logs one ``RAG_INGEST_HELD_BACK`` line, and skips
``fetch`` while that token is unchanged. A held-back document does not make the run incomplete.
When it has a stored object, that object is an older version the source has replaced: the engine
sets ``deprecated: true`` in its stored metadata file, so the retrieval filter drops it, and
deletes its exact rows. Nothing is ever marked removed because it could not be read.

Stale scopes. When one scope (a GitLab project or Confluence space) cannot be listed, the adapter
reports it in ``Changes.stale_scopes`` and keeps its stored keys in ``seen_keys``
(``ChangesBuilder.keep_stale``). The engine records it in ``SyncState.stale`` with its last good sync,
logs one ``RAG_INGEST_PROJECT_STALE`` line, and still reports the run complete; the batch result
counts it, so the commit records ``partial = true``. When every scope is stale the run raises
``SourceUnavailable``.

Confirmed deletions. A stored key that a listed scope no longer reports (a GitLab compare
``deleted`` or rename, a path missing from a walked tree, a Confluence page id missing from every
configured space) is marked removed in the run's first checkpoint, even when another document of that
scope is unread: completeness withholds the cursor and the last complete sync, never a confirmed removal marker.

Change-only. An adapter lists only what changed since the stored sync state. A key in
``seen_keys`` but not in ``refs`` keeps its stored entry (and its held-back record), so nothing is
fetched for it. ``StateEntry.version`` holds the source's change token (GitLab blob id, Confluence
page version). ``StateEntry.claimed`` keeps the identifiers a document lost in a conflict;
``reclaimable_keys`` names the documents to fetch again once such an identifier is free. Per scope
(a key prefix ending in "/") the adapter reports a cursor in ``Changes.cursors``; the engine stores
it only when no document under that prefix was left unread. The state is written only when its
encoded bytes change (I1).

Batches and checkpoints. ``export_batch`` exports the scopes of 1 batch (the ``exportBatch``
action). It keeps the stored keys, cursors and stale records of every other allowlisted scope, and
Marks removed the keys of a scope in no allowlist entry. Inside a scope it saves the state every
``CHECKPOINT_EVERY_DOCUMENTS`` fetched documents, so a run that stops (a crash, a Lambda timeout)
keeps every saved document and the next run resumes from there; the scope keeps its old cursor
until it ends. Before the first read and before every checkpoint it calls ``assert_owner``, which
raises when the source lock changed hands, so nothing is written after that. No clock decides
anything: ``time.monotonic`` only measures the ``RAG_INGEST_SCOPE_DONE`` line.
"""
from __future__ import annotations

import hashlib
import json
import logging
import time
from dataclasses import dataclass, field, replace
from datetime import datetime, timezone
from typing import Callable, Mapping, Protocol

from .metadata import typed_attributes

log = logging.getLogger(__name__)

METADATA_SUFFIX = ".metadata.json"
MAX_DOCUMENT_BYTES = 1024 * 1024  # a larger document is held back
HELD_BACK_LOG_EVENT = "RAG_INGEST_HELD_BACK"  # matched by the exporter's metric filter
STALE_LOG_EVENT = "RAG_INGEST_PROJECT_STALE"  # matched by the exporter's metric filter
SCOPE_DONE_LOG_EVENT = "RAG_INGEST_SCOPE_DONE"  # 1 line per scope of a batch: real calls per scope
# A batch saves the sync state every 200 fetched documents inside a scope. At 80 calls a minute,
# 200 GitLab documents take 150 s: the most a timeout can lose.
CHECKPOINT_EVERY_DOCUMENTS = 200
# A Bedrock KB on S3 Vectors caps custom metadata at 1 KB and 35 keys per vector (D-25); over it,
# the whole ingestion job fails. The budget keeps a margin for what Bedrock adds per vector.
KB_METADATA_CAP_BYTES = 1024
KB_METADATA_CAP_KEYS = 35
METADATA_MAX_BYTES = KB_METADATA_CAP_BYTES * 9 // 10  # 921: 10% margin
METADATA_MAX_KEYS = KB_METADATA_CAP_KEYS - 5  # 30
METADATA_OVER_CAP = "metadata-over-cap"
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
        raise PermanentDocumentError("over 1 MB", scope, path, version)
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        raise PermanentDocumentError("not UTF-8", scope, path, version) from None


def check_metadata_cap(doc: "Document") -> None:
    """Raise ``PermanentDocumentError`` when the metadata file is over the budget. Bytes are the whole
    metadata file as written (UTF-8), an upper bound on its ``metadataAttributes``; keys are counted in
    ``metadataAttributes``."""
    raw = json.loads(doc.metadata_json)
    keys = len(raw.get("metadataAttributes", {})) if isinstance(raw, dict) else 0
    if len(doc.metadata_json.encode("utf-8")) > METADATA_MAX_BYTES or keys > METADATA_MAX_KEYS:
        raise PermanentDocumentError(METADATA_OVER_CAP, doc.scope, doc.path, doc.version)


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
    exact_eligible: bool = True  # False drops its identifiers (deprecated or empty evidence)
    origin: object = None  # the adapter's own record, handed to the exact index to build a row
    version: str = ""  # the source's change token, kept in the sync state
    label: str = ""  # the source's own name for the document, kept in the sync state
    parent: str = ""  # the source's parent of the document (Confluence parent page id), kept in the sync state
    scope: str = ""  # GitLab project or Confluence space, for a held-back document
    path: str = ""  # GitLab file path or Confluence page id, for a held-back document


@dataclass(frozen=True)
class Changes:
    """What ``list_changes`` found. ``refs`` maps an object key to what ``fetch`` needs."""

    refs: Mapping[str, object]
    seen_keys: frozenset[str]
    # The source's change token per ref, known before fetching (GitLab blob id, Confluence page
    # version). A held-back document whose token is unchanged is not fetched again.
    versions: Mapping[str, str] = field(default_factory=dict)
    # Projects or spaces that could not be listed after retries: scope -> reason. The adapter MUST
    # also put each one's stored keys in ``seen_keys``, so nothing in it is marked removed.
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
    claimed: tuple[Identifier, ...] = ()  # identifiers it claimed but lost in a conflict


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


def reclaimable_keys(state: "SyncState") -> frozenset[str]:
    """Documents an adapter fetches again although unchanged: each is the only stored claimant of
    an identifier it lost in a conflict and that no document indexes now (the winner was deleted
    or dropped it). Its next fetch claims the identifier like any fetched document."""
    indexed = {i.key for e in state.entries.values() for i in e.identifiers}
    claimants: dict[str, set[str]] = {}
    for entry in state.entries.values():
        for ident in entry.claimed:
            claimants.setdefault(ident.key, set()).add(entry.key)
    return frozenset(
        key for ident, keys in claimants.items() if len(keys) == 1 and ident not in indexed
        for key in keys if key not in state.held_back
    )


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
    state_key: str  # where the source's sync state object lives, outside every indexed prefix
    key_prefix: str  # every object key of the source starts with it, for example "gitlab/"
    scopes: tuple[str, ...]  # the allowlisted projects or spaces (ADR-0010)
    cursor_fields: tuple[str, ...]  # the non-empty string fields of every stored cursor
    optional_cursor_fields: tuple[str, ...]  # string fields a stored cursor may also hold
    identifier_kinds: frozenset[str]  # the exact-index identifier kinds the source may store

    def scope_prefix(self, scope: str) -> str:
        """The key prefix of a scope's documents, ending in "/"; also its cursor key."""
        ...

    def list_changes(self, state: SyncState, scopes: tuple[str, ...] | None = None) -> Changes:
        """List ``scopes`` (all when None). Only a full listing applies
        ``fail_closed_when_every_scope_is_stale``; ``export_batch`` applies it to its batch."""
        ...

    def fetch(self, ref: object) -> Document | None: ...


class ObjectStore(Protocol):
    def get(self, key: str) -> bytes | None: ...

    def put(self, key: str, body: bytes) -> None: ...

    def delete(self, key: str) -> None:
        """Idempotent: deleting a missing key is not an error (a removal marker that runs again)."""
        ...


class ExactIndex(Protocol):
    def put_identifier(self, identifier: Identifier, origin: object) -> None: ...

    def delete_identifier(self, identifier: Identifier) -> None: ...


class StateCorruptError(RuntimeError):
    """Stored sync state that cannot safely drive removal markers or exact-row ownership: the run
    stops before it asks the source anything (the request is refused)."""


class SourceUnavailable(RuntimeError):
    """No scope of a source could be listed: an outage, not one broken scope. Nothing is
    marked removed."""


class ScopeUnreadable(Exception):
    """A source client could not read one project or space after retries; the adapter marks it
    stale (``ChangesBuilder.keep_stale``)."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def fail_closed_when_every_scope_is_stale(scopes, stale: Mapping[str, str]) -> None:
    """Raise ``SourceUnavailable`` when every configured scope (project or space) is stale."""
    if scopes and len(stale) == len(scopes):
        raise SourceUnavailable(f"cannot list any allowlisted scope: {dict(stale)}")


@dataclass
class ChangesBuilder:
    """What an adapter collects while it lists its scopes, one scope after the other."""

    refs: dict[str, object] = field(default_factory=dict)
    seen: set[str] = field(default_factory=set)
    versions: dict[str, str] = field(default_factory=dict)
    stale: dict[str, str] = field(default_factory=dict)
    cursors: dict[str, Mapping[str, str]] = field(default_factory=dict)

    def keep_stale(self, state: SyncState, scope: str, prefix: str, reason: str) -> None:
        """A scope that could not be listed keeps every stored key and its stored cursor."""
        self.stale[scope] = reason
        self.seen |= stored_keys_under(state, [prefix])
        if prefix in state.cursors:
            self.cursors[prefix] = state.cursors[prefix]

    def build(self, every_scope: tuple[str, ...] | None) -> Changes:
        """``every_scope`` is the allowlist when the adapter listed all of it: such a listing fails
        closed when every scope is stale. ``export_batch`` applies that rule to its own batch."""
        if every_scope is not None:
            fail_closed_when_every_scope_is_stale(every_scope, self.stale)
        return Changes(
            refs=self.refs, seen_keys=frozenset(self.seen), versions=self.versions,
            stale_scopes=self.stale, cursors=self.cursors,
        )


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
                "claimed": [{"kind": i.kind, "value": i.value} for i in e.claimed],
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
            f"{adapter.name} sync state at {adapter.state_key} is corrupt ({exc}); refusing to sync"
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
        claimed=_identifiers(adapter, raw.get("claimed")),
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
    """Everything one run writes or deletes, decided before any mutation (``plan_sync``)."""

    docs: tuple[DocPlan, ...]
    removal_markers: tuple[StateEntry, ...]
    identifier_puts: tuple[tuple[Identifier, Document], ...]
    identifier_deletes: tuple[Identifier, ...]
    conflicts: int  # identifiers dropped because more than one owner claimed them


def plan_sync(documents: list[Document], prior: SyncState, seen_keys: frozenset[str]) -> SyncPlan:
    """Pure: decide what to write, which exact rows to put or delete, and what to mark removed."""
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
    puts, deletes, conflicts = _plan_identifiers(documents, by_key, prior, seen_keys)
    removal_markers = tuple(e for k, e in prior.entries.items() if k not in seen_keys)
    return SyncPlan(tuple(by_key.values()), removal_markers, puts, deletes, conflicts)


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
            plan.document, plan.body_sha, plan.metadata_sha, plan.write_body, plan.write_metadata,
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
    state (so they are not marked removed next run); marked removed ones are dropped."""
    entries: dict[str, StateEntry] = {}
    for d in plan.docs:
        doc = d.document
        lost = tuple(i for i in doc.identifiers if i not in d.indexed_identifiers) if doc.exact_eligible else ()
        entries[doc.key] = StateEntry(
            doc.key, d.body_sha, d.metadata_sha, doc.version, d.indexed_identifiers, doc.label, doc.parent, lost
        )
    for key in seen_keys:
        if key not in entries and key in prior.entries:
            entries[key] = prior.entries[key]
    return SyncState(entries=entries)


@dataclass(frozen=True)
class SyncResult:
    """The one result type for every source."""

    written: int = 0  # document bodies (re)written
    marked_removed: int = 0
    export_complete: bool = True
    incomplete: int = 0  # listed documents left unread (kept at their stored state)
    held_back: int = 0  # documents held back after this run
    stale: int = 0  # projects or spaces that could not be listed (kept; the run stays complete)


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
    """Export 1 batch of scopes. ``assert_owner`` raises when this run no longer holds the source
    lock; it runs before the first read and before every checkpoint, so nothing is written after
    the lock changed hands. ``meter`` returns the source requests and HTTP 429 answers so far, for
    the ``RAG_INGEST_SCOPE_DONE`` lines."""
    assert_owner()
    raw_state = store.get(adapter.state_key)
    prior = decode_state(adapter, raw_state)

    # Each scope is listed on its own, so its requests count in its own line.
    listed: list[tuple[str, Changes, tuple[int, int], float]] = []
    for scope in scopes:
        before, started = meter(), time.monotonic()
        listed.append((scope, adapter.list_changes(prior, (scope,)), before, started))
    new_stale = {s: r for _, c, _, _ in listed for s, r in c.stale_scopes.items()}
    fail_closed_when_every_scope_is_stale(scopes, new_stale)

    # The batch scope filter: the other allowlisted scopes keep their stored keys, cursors and
    # stale records. A stored key in no allowlisted scope is not seen, so it is marked removed.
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
        written, marked_removed = run.written, run.marked_removed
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
            "written": run.written - written, "marked_removed": run.marked_removed - marked_removed,
        }))
    assert_owner()
    run.checkpoint(())  # Removal markers and cursors when no scope had a document to fetch

    prefixes = [adapter.scope_prefix(s) for s in scopes]
    return SyncResult(
        written=run.written,
        marked_removed=run.marked_removed,
        export_complete=not run.unread,
        incomplete=len(run.unread),
        held_back=sum(1 for k in run.state.held_back if any(k.startswith(p) for p in prefixes)),
        stale=len(new_stale),
    )


class _Run:
    """One run's progress. Each ``checkpoint`` is a complete engine step on its own: it plans the
    documents fetched since the last one against the state saved last, writes, and saves the state.
    Refs not fetched yet count as seen and unread, so nothing of theirs is marked removed and
    their scope keeps its prior cursor."""

    def __init__(self, adapter, store, exact, changes: Changes, prior: SyncState, raw_state, stale) -> None:
        self.adapter, self.store, self.exact, self.changes = adapter, store, exact, changes
        self.prior_cursors = prior.cursors
        self.state, self.raw_state, self.stale = prior, raw_state, stale
        self.pending = set(changes.refs)
        self.documents: list[Document] = []
        self.unread: set[str] = set()
        self.held_back = dict(prior.held_back)
        self.superseded: set[str] = set()  # held back in this step: their stored version is withdrawn
        self.written = 0  # bodies written, for the result and the scope lines
        self.marked_removed = 0

    def fetch(self, keys) -> None:
        for key in keys:
            version = self.changes.versions.get(key)
            held = self.held_back.get(key)
            if held is not None and held.version == version:
                continue  # failed permanently at this version: not fetched again
            try:
                doc = self.adapter.fetch(self.changes.refs[key])
                if doc is not None:
                    check_metadata_cap(doc)  # never write a metadata file that fails the ingestion job
            except PermanentDocumentError as exc:
                self.held_back[key] = _hold_back(self.adapter.name, key, version or exc.version, exc)
                self.superseded.add(key)
                continue
            if doc is None:
                self.unread.add(key)
            else:
                self.documents.append(doc)
                self.held_back.pop(key, None)

    def checkpoint(self, keys) -> None:
        self.pending -= set(keys)
        changes, held = self.changes, self.unread | self.pending
        # An unread or held-back document is never marked removed, whatever the adapter listed. A
        # held-back record the adapter saw unchanged, or in a stale scope, is kept too.
        in_stale_scope = {k for k, q in self.held_back.items() if q.scope in changes.stale_scopes}
        seen = changes.seen_keys | held | (
            set(self.held_back) & (set(changes.refs) | changes.seen_keys | in_stale_scope)
        )
        self.held_back = {k: q for k, q in self.held_back.items() if k in seen}
        plan = plan_sync(self.documents, self.state, seen)
        if self.exact is None and (plan.identifier_puts or plan.identifier_deletes):
            raise ValueError(f"{self.adapter.name} has exact-index work but no exact index")

        for d in plan.docs:
            doc = d.document
            if d.write_body:
                self.store.put(doc.key, doc.body.encode("utf-8"))
                self.written += 1
            if d.write_metadata:
                self.store.put(metadata_key(doc.key), doc.metadata_json.encode("utf-8"))

        # Deletes never touch a key another document still owns.
        for ident in plan.identifier_deletes:
            self.exact.delete_identifier(ident)
        for ident, doc in plan.identifier_puts:
            self.exact.put_identifier(ident, doc.origin)

        # Removal markers delete the objects only; their identifiers are already in identifier_deletes.
        for entry in plan.removal_markers:
            self.store.delete(entry.key)
            self.store.delete(metadata_key(entry.key))
        self.marked_removed += len(plan.removal_markers)

        # A stored document whose newer version is held back keeps its object, but its metadata
        # file says ``deprecated`` (the retrieval filter drops it) and its exact rows go.
        withdrawn = {}
        for key in sorted(self.superseded & set(self.state.entries) & seen):
            entry = self.state.entries[key]
            for ident in entry.identifiers:
                self.exact.delete_identifier(ident)
            sha = self._mark_deprecated(key)
            withdrawn[key] = replace(entry, identifiers=(), claimed=(), metadata_sha=sha or entry.metadata_sha)
        self.superseded = set()

        state = next_state(plan, self.state, seen)
        state.entries.update(withdrawn)
        state.held_back = self.held_back
        state.stale = self.stale
        state.cursors = _cursors(changes.cursors, self.prior_cursors, held)
        encoded = encode_state(state)
        if encoded != self.raw_state:  # I1: an unchanged run rewrites nothing, not even the state
            self.store.put(self.adapter.state_key, encoded)
            self.raw_state = encoded
        self.state, self.documents = state, []

    def _mark_deprecated(self, key: str) -> str | None:
        """Set ``deprecated: true`` in the stored metadata file of ``key``; return the SHA of the metadata file
        now stored, or None when there is none. Unchanged bytes are not rewritten (I1)."""
        raw = self.store.get(metadata_key(key))
        if raw is None:
            return None
        text = raw.decode("utf-8")
        metadata = json.loads(text)
        metadata.setdefault("metadataAttributes", {})["deprecated"] = typed_attributes({"deprecated": True})["deprecated"]
        marked = json.dumps(metadata, sort_keys=True, separators=(",", ":"))  # as ``serialize_metadata``
        if marked != text:
            self.store.put(metadata_key(key), marked.encode("utf-8"))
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
