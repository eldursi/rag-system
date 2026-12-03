"""The shared ingestion engine: one sync loop for every source.

Adapter contract. A source is an adapter (``SourceAdapter`` below) with 2 operations:

1. ``list_documents`` - given the stored sync state, report which documents of 1 project
   or space to fetch (``Changes.refs``) and which object keys the source proved still exist
   (``Changes.seen_keys``). It MUST raise rather than return a partial listing: a key missing from
   ``seen_keys`` is marked removed.
2. ``fetch(ref)`` - read one document and return it rendered (body and metadata file), or ``None`` when it could not be read. An unread document keeps its stored
   object and makes the run incomplete, so the workflow withholds the Last complete sync (F3).

Engine owns. SHA-gated writes of bodies and metadata files (unchanged bytes are never rewritten,
I1), removal markers, completeness, and the sync state, which it encodes in 1 format for every source
(``encode_checkpoint``, ``decode_checkpoint``). It starts no KB ingestion job and writes no source record:
the IndexSource machine starts the job. The source lock has 2 kinds of writer: ``common.lock`` (called by
the acceptance and FinaliseResult Lambdas) and 3 native Step Functions states (MarkDraining and Release in
ImportSource, RecordIndexJob in IndexSource). Only ``common.lock`` writes the Last complete sync.

Failure policy. Transient HTTP errors are retried inside the source clients (``common.retry``); a
document that still fails makes ``fetch`` return ``None`` (unread). A permanent failure (not
UTF-8) makes ``fetch`` raise ``PermanentDocumentError``; the engine raises it itself, before any
write, for a body over 1 MB and for a metadata file that is malformed or over the KB metadata budget
(``check_document``, ``metadata.check_budget``). The engine
holds back the document (``ImportCheckpoint.excluded``, keyed by the change token in
``Changes.versions``), keeps its stored object, logs one ``RAG_INGEST_HELD_BACK`` line, and skips
``fetch`` while that token is unchanged. A held-back document does not make the run incomplete.
When it has a stored object, that object is an older version the source has replaced: the engine
sets ``deprecated: true`` in its stored metadata file, so the retrieval filter drops it. Nothing is ever marked removed because it could not be read.

Stale projects_or_spaces. When one project_or_space (a GitLab project or Confluence space) cannot be listed, the adapter
raises ``ListingUnavailable``. The engine keeps that project_or_space's stored keys and stored cursor, records it
in ``ImportCheckpoint.unreadable`` with its last good sync, logs one ``RAG_INGEST_PROJECT_STALE`` line, and
still reports the run complete; the batch result counts it, so the commit records ``partial = true``.
When every project_or_space is unreadable, ImportSource reports a source outage.

Confirmed deletions. A stored key that a listed project_or_space no longer reports (a GitLab compare
``deleted`` or rename, a path missing from a walked tree, a Confluence page id missing from every
configured space) is marked removed in the run's first checkpoint, even when another document of that
project_or_space is unread: completeness withholds the cursor and the last complete sync, never a confirmed removal marker.

Change-only. An adapter lists only what changed since the stored sync state. A key in
``seen_keys`` but not in ``refs`` keeps its stored entry (and its held-back record), so nothing is
fetched for it. ``StateEntry.version`` holds the source's change token (GitLab blob id, Confluence
page version). Per project_or_space
(a key prefix ending in "/") the adapter reports a cursor in ``Changes.cursors``; the engine stores
it only when no document under that prefix was left unread. The state is written only when its
encoded bytes change (I1).

Scopes and checkpoints. ``import_batch`` imports a bounded part of 1 project_or_space (1 project or space) under
its checkpoint claim (spec 3.1, 9.1); each project_or_space has its own checkpoint. Inside a project_or_space it saves the
checkpoint every ``checkpoint_every`` fetched documents, so a call that stops (the time margin, a crash,
a Lambda timeout) keeps every saved document and the next call resumes from there; the project_or_space keeps its
old cursor until it ends. Before every write it calls ``assert_owner``, which raises when the source
lock changed hands, so nothing is written after that. A project_or_space that left the allowlist is removed by
``common.cleanup_removed_content``. ``time.monotonic`` is not read here; the worker's time margin
(``common.import_worker``) decides when a call stops.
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
EXCLUDED_DOCUMENT_LOG_EVENT = "RAG_INGEST_HELD_BACK"  # matched by the importer's metric filter
LISTING_FAILED_LOG_EVENT = "RAG_INGEST_PROJECT_STALE"  # matched by the importer's metric filter
IMPORT_BATCH_LOG_EVENT = "RAG_INGEST_SCOPE_DONE"  # 1 line per project_or_space call (common.import_worker)
# Save the sync state after every 200 fetched documents in a project_or_space. A timeout can lose at most
# the documents fetched since the last save.
CHECKPOINT_EVERY_DOCUMENTS = 200
CHECKPOINT_VERSION = 1


class PermanentDocumentError(Exception):
    """A document that fails the same way until it changes. ``fetch`` raises it; the engine
    holds back the document instead of retrying it every run."""

    def __init__(self, reason: str, project_or_space: str, path: str, version: str = "") -> None:
        super().__init__(f"{project_or_space}/{path}: {reason}")
        # ``version`` is the change token read with the document (a GitLab blob id), used when the
        # listing did not report one (a compare lists paths only).
        self.reason, self.project_or_space, self.path, self.version = reason, project_or_space, path, version


def readable_text(raw: bytes, project_or_space: str, path: str, version: str = "") -> str:
    """Decode one document, or raise ``PermanentDocumentError`` (over 1 MB, or not UTF-8)."""
    if len(raw) > MAX_DOCUMENT_BYTES:
        raise PermanentDocumentError(BODY_OVER_CAP, project_or_space, path, version)
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        raise PermanentDocumentError("not UTF-8", project_or_space, path, version) from None


def check_document(doc: "Document") -> None:
    """Raise ``PermanentDocumentError`` for a body over 1 MB, or a metadata file that is malformed or
    over the budget (``metadata.check_budget``), whatever the source."""
    reason = BODY_OVER_CAP if len(doc.body.encode("utf-8")) > MAX_DOCUMENT_BYTES else metadata.check_budget(doc.metadata_json)
    if reason is not None:
        raise PermanentDocumentError(reason, doc.project_or_space, doc.path, doc.version)


@dataclass(frozen=True)
class Identifier:
    """A declared identifier retained in source metadata for evaluation drafting."""

    kind: str
    value: str

    @property
    def key(self) -> str:
        # The metadata representation used by evaluation drafting.
        return f"{self.kind}#{self.value}"


@dataclass(frozen=True)
class Document:
    """One fetched document, rendered and ready to write."""

    key: str  # object key of the body; also the document's key in the sync state
    body: str  # Markdown (GitLab) or HTML (Confluence) text; encoded as UTF-8 when written
    metadata_json: str  # serialized ``<key>.metadata.json``
    version: str = ""  # the source's change token, kept in the sync state
    label: str = ""  # the source's own name for the document, kept in the sync state
    parent: str = ""  # the source's parent of the document (Confluence parent page id), kept in the sync state
    project_or_space: str = ""  # GitLab project or Confluence space, for a held-back document
    path: str = ""  # GitLab file path or Confluence page id, for a held-back document


@dataclass(frozen=True)
class Changes:
    """What ``list_scope`` found. ``refs`` maps an object key to what ``fetch`` needs."""

    refs: Mapping[str, object]
    seen_keys: frozenset[str]
    # The source's change token per ref, known before fetching (GitLab blob id, Confluence page
    # version). A held-back document whose token is unchanged is not fetched again.
    versions: Mapping[str, str] = field(default_factory=dict)
    # Projects or spaces that could not be listed after retries: project_or_space -> reason. Only the engine
    # sets it (``_list_resumable``), with each one's stored keys in ``seen_keys``.
    unreadable_projects_or_spaces: Mapping[str, str] = field(default_factory=dict)
    # The source's new cursor per project_or_space key prefix. Kept at its prior value while a document under
    # that prefix is unread. A project_or_space absent here loses its stored cursor.
    cursors: Mapping[str, Mapping[str, str]] = field(default_factory=dict)


@dataclass(frozen=True)
class StateEntry:
    """The stored state of one document: its write-gate SHAs, change token and indexed identifiers."""

    key: str
    body_sha: str
    metadata_sha: str
    version: str = ""
    label: str = ""
    parent: str = ""


@dataclass(frozen=True)
class ExcludedDocument:
    """A document that failed permanently at ``version`` (blob id or page version)."""

    key: str
    version: str
    reason: str
    project_or_space: str  # GitLab project or Confluence space
    path: str  # GitLab file path or Confluence page id

    def to_json(self) -> dict:
        return {"version": self.version, "reason": self.reason, "projectOrSpace": self.project_or_space, "path": self.path}

    @classmethod
    def from_json(cls, key: str, raw: object) -> "ExcludedDocument":
        """Raises ValueError on a malformed record, so state decoding refuses the request."""
        fields = ("version", "reason", "projectOrSpace", "path")
        if not isinstance(raw, dict) or any(not isinstance(raw.get(f), str) for f in fields):
            raise ValueError(f"invalid held-back record for {key}")
        return cls(key, *(raw[f] for f in fields))


@dataclass(frozen=True)
class UnreadableProjectOrSpace:
    """A project or space that could not be listed; its documents are kept as they were."""

    project_or_space: str  # GitLab project or Confluence space
    reason: str
    last_good_sync: str  # UTC ISO snapshot time of the last good sync; "" when unknown

    def to_json(self) -> dict:
        return {"reason": self.reason, "lastGoodSync": self.last_good_sync}

    @classmethod
    def from_json(cls, project_or_space: str, raw: object) -> "UnreadableProjectOrSpace":
        """Raises ValueError on a malformed record, so state decoding refuses the request."""
        if not isinstance(raw, dict) or any(not isinstance(raw.get(f), str) for f in ("reason", "lastGoodSync")):
            raise ValueError(f"invalid unreadable record for {project_or_space}")
        return cls(project_or_space, raw["reason"], raw["lastGoodSync"])


def stored_keys_under(state: "ImportCheckpoint", prefixes) -> frozenset[str]:
    """The stored document and held-back record keys under any of ``prefixes``: what an adapter keeps for
    a unreadable or unchanged project or space. Each prefix ends with "/", so ``team/a/`` never matches
    ``team/ab/``."""
    return frozenset(k for k in (*state.entries, *state.excluded) if any(k.startswith(p) for p in prefixes))


@dataclass
class ImportCheckpoint:
    """What the last run left: per-document entries, held-back documents, unreadable projects_or_spaces and cursors."""

    entries: dict[str, StateEntry] = field(default_factory=dict)
    excluded: dict[str, ExcludedDocument] = field(default_factory=dict)
    unreadable: dict[str, UnreadableProjectOrSpace] = field(default_factory=dict)  # project_or_space -> unreadable record
    cursors: dict[str, dict[str, str]] = field(default_factory=dict)  # project_or_space key prefix -> cursor


class SourceAdapter(Protocol):
    name: str  # equals SOURCE_NAME and the lock key suffix
    checkpoint_prefix: str  # the source's checkpoint folder (projects_or_spaces/ below it), outside every indexed prefix
    key_prefix: str  # every object key of the source starts with it, for example "gitlab/"
    projects_or_spaces: tuple[str, ...]  # the allowlisted projects or spaces (ADR-0010)
    cursor_fields: tuple[str, ...]  # the non-empty string fields of every stored cursor
    optional_cursor_fields: tuple[str, ...]  # string fields a stored cursor may also hold

    def document_prefix(self, project_or_space: str) -> str:
        """The key prefix of a project_or_space's documents, ending in "/"; also its cursor key."""
        ...

    def list_documents(self, state: ImportCheckpoint, project_or_space: str, listing: dict | None, should_stop):
        """List 1 project or space. Raises ``ListingUnavailable`` when it cannot be listed; the engine
        then keeps that project_or_space's stored keys and cursor and records it as unreadable."""
        ...

    def fetch(self, ref: object) -> Document | None: ...


class ObjectStore(Protocol):
    def get(self, key: str) -> bytes | None: ...

    def put(self, key: str, body: bytes) -> None: ...

    def delete(self, key: str) -> None:
        """Idempotent: deleting a missing key is not an error (a removal marker that runs again)."""
        ...


class StateCorruptError(RuntimeError):
    """Stored sync state that cannot safely drive removal markers: the run
    stops before it asks the source anything (the request is refused)."""


class ListingUnavailable(Exception):
    """A source client could not read one project or space after retries. The adapter lets it
    propagate; ``import_batch`` keeps the project_or_space and marks it unreadable."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def encode_checkpoint(state: ImportCheckpoint) -> bytes:
    """The persisted sync state, the same layout for every source. Sorted, compact JSON, so the
    same state gives the same bytes (I1). The held-back and unreadable records are absent when empty."""
    payload: dict = {
        "version": CHECKPOINT_VERSION,
        "entries": {
            e.key: {
                "body_sha": e.body_sha,
                "metadata_sha": e.metadata_sha,
                "version": e.version,
                "label": e.label,
                "parent": e.parent,
            }
            for e in state.entries.values()
        },
        "cursors": {prefix: dict(cursor) for prefix, cursor in state.cursors.items()},
    }
    if state.excluded:
        payload["excluded"] = {key: q.to_json() for key, q in state.excluded.items()}
    if state.unreadable:
        payload["unreadable"] = {project_or_space: s.to_json() for project_or_space, s in state.unreadable.items()}
    return json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")


def decode_checkpoint(adapter: SourceAdapter, raw: bytes | None) -> ImportCheckpoint:
    """Read what ``encode_checkpoint`` wrote; ``None`` is a first run. Anything else that does not
    parse (another format version, a key outside the source's prefix, a malformed record) raises
    ``StateCorruptError``: treating it as empty would forget what to mark removed.
    To start again, delete the state object once."""
    if raw is None:
        return ImportCheckpoint()
    try:
        payload = json.loads(raw.decode("utf-8"))
        if not isinstance(payload, dict) or payload.get("version") != CHECKPOINT_VERSION:
            raise ValueError("unsupported shape or version")
        if "quarantined" in payload:
            # An older release stored the held-back documents under this name. Reading the state
            # without them would lose the record, so refuse it: delete the state object once.
            raise ValueError("the held-back documents are stored under the old name 'quarantined'")
        entries = {key: _entry(adapter, key, e) for key, e in _object(payload, "entries").items()}
        cursors = {prefix: _cursor(adapter, prefix, c) for prefix, c in _object(payload, "cursors").items()}
        raw_held_back = _object(payload, "excluded")
        if any(not key.startswith(adapter.key_prefix) for key in raw_held_back):
            raise ValueError("a held-back key is outside the source prefix")
        excluded = {key: ExcludedDocument.from_json(key, q) for key, q in raw_held_back.items()}
        unreadable = {project_or_space: UnreadableProjectOrSpace.from_json(project_or_space, s) for project_or_space, s in _object(payload, "unreadable").items()}
    except (ValueError, UnicodeDecodeError) as exc:
        raise StateCorruptError(
            f"{adapter.name} sync state is corrupt ({exc}); refusing to sync"
        ) from exc
    return ImportCheckpoint(entries=entries, excluded=excluded, unreadable=unreadable, cursors=cursors)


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
        key=key, body_sha=raw["body_sha"], metadata_sha=raw["metadata_sha"], version=raw["version"], label=raw["label"], parent=raw["parent"],
    )


def _cursor(adapter: SourceAdapter, prefix: str, raw: object) -> dict[str, str]:
    if not prefix.startswith(adapter.key_prefix) or not prefix.endswith("/"):
        raise ValueError(f"cursor {prefix} is not a project_or_space prefix of the source")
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
    if key.lower().endswith(".md"):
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

    @property
    def unchanged(self) -> bool:
        return not (self.write_body or self.write_metadata)


@dataclass(frozen=True)
class SyncPlan:
    """Everything one run writes or deletes, decided before any mutation (``plan_checkpoint``)."""

    docs: tuple[DocPlan, ...]
    removal_markers: tuple[StateEntry, ...]


def _plan_sync(documents, prior: ImportCheckpoint, seen_keys) -> SyncPlan:
    """Decide what to write and what to mark removed."""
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
    removal_markers = tuple(e for k, e in prior.entries.items() if k not in seen_keys)
    return SyncPlan(tuple(by_key.values()), removal_markers)


@dataclass(frozen=True)
class CheckpointPlan:
    """What one checkpoint writes and keeps, decided before any write (``plan_checkpoint``)."""

    sync: SyncPlan
    seen: frozenset[str]  # keys that still exist: never marked removed
    held: frozenset[str]  # unread or not fetched yet: their project_or_space keeps its prior cursor
    excluded: dict[str, ExcludedDocument]  # the held-back records the next state keeps
    withdraw: tuple[str, ...]  # stored documents whose newer version is held back, sorted


def plan_checkpoint(
    *, prior: ImportCheckpoint, documents, changes: Changes, unread, pending,
    excluded: Mapping[str, ExcludedDocument], superseded,
) -> CheckpointPlan:
    """Pure: plan 1 checkpoint of a run against the state saved last (``prior``).

    ``documents`` were fetched since the last checkpoint; ``unread`` fetched as None; ``pending``
    are refs not fetched yet; ``excluded`` is every held-back record so far; ``superseded`` the
    keys held back since the last checkpoint. Seen rules: a key the adapter saw, an unread or pending
    key, and a held-back record the adapter listed, saw, or that sits in a unreadable project_or_space are seen;
    every other stored key is marked removed and every other held-back record is dropped. A
    superseded key that is stored and seen is withdrawn (``deprecated`` metadata)."""
    held = frozenset(unread) | frozenset(pending)
    in_stale_scope = {k for k, q in excluded.items() if q.project_or_space in changes.unreadable_projects_or_spaces}
    seen = frozenset(changes.seen_keys | held | (
        set(excluded) & (set(changes.refs) | changes.seen_keys | in_stale_scope)
    ))
    return CheckpointPlan(
        sync=_plan_sync(list(documents), prior, seen),
        seen=seen,
        held=held,
        excluded={k: q for k, q in excluded.items() if k in seen},
        withdraw=tuple(sorted(set(superseded) & set(prior.entries) & seen)),
    )


def finish_state(
    plan: CheckpointPlan, prior: ImportCheckpoint, withdrawn_shas: Mapping[str, str | None],
    unreadable: Mapping[str, UnreadableProjectOrSpace], cursors: Mapping[str, Mapping[str, str]],
    prior_cursors: Mapping[str, dict[str, str]],
) -> ImportCheckpoint:
    """Pure: the full state saved after a checkpoint.

    Entries: each fetched document's new entry; a seen but unfetched document keeps its stored
    entry; a key marked removed is dropped. A withdrawn key keeps its entry with no identifiers and
    no claims, and the metadata SHA in ``withdrawn_shas`` (None: no metadata file stored, the old SHA
    stays). Cursors: a project_or_space's new cursor from ``cursors``, unless a held key is under its prefix:
    then its cursor from the run start (``prior_cursors``), or none."""
    entries: dict[str, StateEntry] = {}
    for d in plan.sync.docs:
        doc = d.document
        entries[doc.key] = StateEntry(
            doc.key, d.body_sha, d.metadata_sha, doc.version, doc.label, doc.parent
        )
    for key in plan.seen:
        if key not in entries and key in prior.entries:
            entries[key] = prior.entries[key]
    for key in plan.withdraw:
        entry = prior.entries[key]
        entries[key] = replace(
            entry, metadata_sha=withdrawn_shas.get(key) or entry.metadata_sha
        )
    next_cursors: dict[str, dict[str, str]] = {}
    for prefix, cursor in cursors.items():
        if not any(k.startswith(prefix) for k in plan.held):
            next_cursors[prefix] = dict(cursor)
        elif prefix in prior_cursors:
            next_cursors[prefix] = prior_cursors[prefix]
    return ImportCheckpoint(entries=entries, excluded=dict(plan.excluded), unreadable=dict(unreadable), cursors=next_cursors)


@dataclass(frozen=True)
class ImportResult:
    """The one result type for every source."""

    written: int = 0  # document bodies (re)written
    marked_removed: int = 0
    import_complete: bool = True
    incomplete: int = 0  # listed documents left unread (kept at their stored state)
    excluded: int = 0  # documents held back after this run
    unreadable: int = 0  # projects or spaces that could not be listed (kept; the run stays complete)


@dataclass(frozen=True)
class BatchResult:
    """1 project_or_space worker call (spec 2.2): ``done``, ``more`` (time margin reached, refs still pending) or
    ``wait`` (the source asked for a wait longer than the call can sleep)."""

    status: str
    result: ImportResult
    wait_seconds: int = 0


def import_batch(adapter: SourceAdapter, store: ObjectStore,
                 project_or_space: str, claim, assert_owner: Callable[[], None], last_sync: str = "",
                 checkpoint_every: int = CHECKPOINT_EVERY_DOCUMENTS,
                 should_stop: Callable[[], bool] = lambda: False) -> BatchResult:
    """Import a bounded part of one project_or_space under a conditional checkpoint claim.

    The caller must acquire the claim and complete any required repair first. Each call lists the
    project_or_space again; the listing skips every document already saved at its listed version, and the cursor
    moves only when no ref is pending, so a project_or_space larger than 1 call finishes over several calls.
    ``should_stop`` is asked after each checkpoint (the time margin): pending refs stay seen and
    unread, so nothing is marked removed for them. A ``WaitRequired`` from the source saves the
    documents fetched so far and returns ``wait``."""
    assert_owner()
    if project_or_space not in adapter.projects_or_spaces:
        raise ValueError(f"project_or_space is not configured for import: {project_or_space}")
    if claim.project_or_space != project_or_space:
        raise ValueError('claim belongs to another project_or_space')
    raw_state = json.dumps(claim.state, sort_keys=True, separators=(',', ':')).encode('utf-8')
    prior = decode_checkpoint(adapter, raw_state)
    prefix = adapter.document_prefix(project_or_space)
    if (any(not key.startswith(prefix) for key in (*prior.entries, *prior.excluded))
            or any(key != prefix for key in prior.cursors)
            or any(key != project_or_space for key in prior.unreadable)):
        raise ValueError('project_or_space checkpoint contains another project_or_space')
    key = listing_key(adapter, project_or_space)
    raw_listing = store.get(key)
    try:
        changes, listing, listing_wait = _list_resumable(adapter, prior, project_or_space, raw_listing, should_stop)
    except WaitRequired as wait:  # nothing written yet: the checkpoint stays as it was
        claim.finish(dict(claim.state))
        return BatchResult("wait", _scope_result(None, prior, {}), wait.seconds)
    if changes is None:  # the listing paused (time margin or a long Retry-After): save it, process nothing yet
        _save_listing(store, key, raw_listing, listing, assert_owner)
        claim.finish(dict(claim.state))
        return BatchResult("wait" if listing_wait else "more", _scope_result(None, prior, {}), listing_wait)
    # 1 unreadable project_or_space is unreadable (D-74): it keeps everything; the run stays complete and the commit is partial.
    # Every project_or_space unreadable is a source outage: ImportSource's completion fails it.
    unreadable = {name: _stale(adapter.name, name, reason,
                          prior.unreadable[name].last_good_sync if name in prior.unreadable else last_sync)
             for name, reason in changes.unreadable_projects_or_spaces.items()}
    run = _Run(adapter, store, changes, prior, raw_state, unreadable, claim, assert_owner)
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
        if raw_listing is not None:  # the project_or_space is complete: its listing is spent
            assert_owner()
            store.delete(key)
    else:  # more calls follow: keep the finished listing, so they list nothing again
        _save_listing(store, key, raw_listing, listing, assert_owner)
    assert_owner()
    claim.finish(json.loads(encode_checkpoint(run.state)))
    return BatchResult(status, _scope_result(run, run.state, unreadable), wait_seconds)


def listing_key(adapter, project_or_space: str) -> str:
    """A project_or_space's saved listing (spec 3.1 ``continuation``): beside the checkpoints, outside every indexed prefix.
    It is large (every listed file), so it is written only when a call pauses, never at each checkpoint."""
    return f"{adapter.checkpoint_prefix}listings/{quote(project_or_space, safe='')}.json"


def _list_resumable(adapter, prior: ImportCheckpoint, project_or_space: str, raw_listing: bytes | None, should_stop):
    """Return the listing, its continuation and wait time. An unreadable project_or_space is unreadable."""
    try:
        return adapter.list_documents(prior, project_or_space, json.loads(raw_listing) if raw_listing else None, should_stop)
    except ListingUnavailable as exc:
        prefix = adapter.document_prefix(project_or_space)
        return Changes(
            refs={}, seen_keys=stored_keys_under(prior, [prefix]), unreadable_projects_or_spaces={project_or_space: exc.reason},
            cursors={prefix: prior.cursors[prefix]} if prefix in prior.cursors else {},
        ), None, 0


def _save_listing(store, key: str, raw_listing: bytes | None, listing: dict | None, assert_owner) -> None:
    if listing is None:
        return
    encoded = json.dumps(listing, sort_keys=True, separators=(",", ":")).encode("utf-8")
    if encoded != raw_listing:  # I1
        assert_owner()
        store.put(key, encoded)


def _scope_result(run, state: ImportCheckpoint, unreadable) -> ImportResult:
    if run is None:
        return ImportResult(import_complete=False, excluded=len(state.excluded), unreadable=len(state.unreadable))
    return ImportResult(written=run.written, marked_removed=run.marked_removed,
                      import_complete=not run.unread and not run.pending, incomplete=len(run.unread),
                      excluded=len(state.excluded), unreadable=len(unreadable))


class _Run:
    """One run's progress. Each ``checkpoint`` is a complete engine step on its own: it plans the
    documents fetched since the last one against the state saved last (``plan_checkpoint``), does
    the writes and deletes, builds the next state (``finish_state``) and saves it. Refs not fetched
    yet count as seen and unread, so nothing of theirs is marked removed and their project_or_space keeps its
    prior cursor."""

    def __init__(self, adapter, store, changes: Changes, prior: ImportCheckpoint, raw_state, unreadable,
                 claim=None, assert_owner=lambda: None) -> None:
        self.adapter, self.store, self.changes = adapter, store, changes
        self.prior_cursors = prior.cursors
        self.state, self.raw_state, self.unreadable = prior, raw_state, unreadable
        self.claim, self.assert_owner = claim, assert_owner
        self.pending = set(changes.refs)
        self.documents: list[Document] = []
        self.unread: set[str] = set()
        self.excluded = dict(prior.excluded)
        self.superseded: set[str] = set()  # held back in this step: their stored version is withdrawn
        self.written = 0  # bodies written, for the result and the project_or_space lines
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
        held = self.excluded.get(key)
        if held is not None and held.version == version:
            return  # failed permanently at this version: not fetched again
        try:
            doc = self.adapter.fetch(self.changes.refs[key])
            if doc is not None:
                check_document(doc)  # never write what fails or is skipped by the ingestion job
        except PermanentDocumentError as exc:
            self.excluded[key] = _hold_back(self.adapter.name, key, version or exc.version, exc)
            self.superseded.add(key)
            return
        if doc is None:
            self.unread.add(key)
        else:
            self.documents.append(doc)
            self.excluded.pop(key, None)

    def checkpoint(self, keys) -> None:
        self.pending -= set(keys)
        plan = plan_checkpoint(
            prior=self.state, documents=self.documents, changes=self.changes, unread=self.unread,
            pending=self.pending, excluded=self.excluded, superseded=self.superseded,
        )
        sync = plan.sync
        # Every step runs under the project_or_space claim (spec 9.1): mark the step's keys in flight first.
        self.assert_owner()
        inflight = {d.document.key for d in sync.docs if d.write_body or d.write_metadata}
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

        # Remove both corpus objects under the document claim.
        for entry in sync.removal_markers:
            self.assert_owner()
            self.store.delete(entry.key)
            self.assert_owner()
            self.store.delete(metadata_key(entry.key))
        self.marked_removed += len(sync.removal_markers)

        # A stored document whose newer version is held back keeps its object, but its metadata
        # file says ``deprecated`` (the retrieval filter drops it).
        withdrawn_shas = {}
        for key in plan.withdraw:
            self.assert_owner()
            withdrawn_shas[key] = self._mark_deprecated(key)

        state = finish_state(plan, self.state, withdrawn_shas, self.unreadable, self.changes.cursors, self.prior_cursors)
        encoded = encode_checkpoint(state)
        self.assert_owner()
        self.claim.checkpoint(json.loads(encoded))
        self.raw_state = encoded
        self.state, self.excluded, self.documents, self.superseded = state, plan.excluded, [], set()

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


def _stale(source: str, project_or_space: str, reason: str, last_good_sync: str) -> UnreadableProjectOrSpace:
    """Record one unreadable project_or_space and write its structured log line (alarmed through OpsAlerts)."""
    log.error("%s %s", LISTING_FAILED_LOG_EVENT, json.dumps(
        {"source": source, "projectOrSpace": project_or_space, "reason": reason, "lastGoodSync": last_good_sync}
    ))
    return UnreadableProjectOrSpace(project_or_space, reason, last_good_sync)


def _hold_back(source: str, key: str, version: str, exc: PermanentDocumentError) -> ExcludedDocument:
    """Record one held-back document and write its one structured log line (alarmed through OpsAlerts)."""
    log.error("%s %s", EXCLUDED_DOCUMENT_LOG_EVENT, json.dumps(
        {"source": source, "projectOrSpace": exc.project_or_space, "path": exc.path, "reason": exc.reason}
    ))
    return ExcludedDocument(key, version, exc.reason, exc.project_or_space, exc.path)


def utc_iso(moment: datetime) -> str:
    """UTC ISO-8601 in whole seconds with a Z suffix. String order equals time order, which the lock
    condition expressions and the last complete sync comparison rely on. Whole seconds always: isoformat()
    drops the fraction when it is 0, and "...04Z" then sorts after "...04.123000Z"."""
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
