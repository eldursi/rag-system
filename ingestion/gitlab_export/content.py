"""Markdown normalization, front matter, S3 keys, exact evidence and the GitLab metadata file.

Everything here is deterministic and free of AWS imports: identical input gives identical bytes,
so the engine's SHA gate (I1) sees only real content changes.
"""
from __future__ import annotations

from common.engine import METADATA_MAX_BYTES
from common.metadata import parse_epoch, serialize_metadata

from .models import IDENTIFIER_KINDS, Identifier, SourceDoc

# Object-key prefix in the S3 spine; the KB's S3 connector is scoped to this prefix.
S3_PREFIX = "gitlab"
# The sync state lives outside every indexed prefix, so the connector never crawls it. The
# exporter's IAM grant is scoped to this folder (infra/constructs/ingestion-construct.ts).
STATE_KEY = "ingestion-state/gitlab/state.json"
# DynamoDB has a 400 KiB item ceiling. Exact evidence is an excerpt, not a second unbounded
# document store; 64 KiB leaves ample room for identifiers and provenance.
MAX_EXACT_EVIDENCE_BYTES = 64 * 1024
_EXACT_EVIDENCE_TRUNCATION_MARKER = "\n\n[Exact evidence excerpt truncated]\n"
# A metadata `stringListValue` holds 1 to 10 items (Bedrock MetadataAttributeValue).
MAX_METADATA_IDENTIFIERS = 10


def normalize(text: str) -> str:
    """Canonicalize so trivial, non-semantic differences (CRLF vs LF, trailing blank lines,
    trailing whitespace) never look like a content change and trigger a needless re-embed (I1).
    """
    # Unify line endings first (Windows/old-Mac → LF).
    unified = text.replace("\r\n", "\n").replace("\r", "\n")
    # Strip trailing whitespace per line, then collapse trailing blank lines to a single LF.
    lines = [line.rstrip() for line in unified.split("\n")]
    body = "\n".join(lines).rstrip("\n")
    return body + "\n" if body else ""


def _strip_bom_and_unify_eol(text: str) -> str:
    # A UTF-8 BOM or CRLF/CR endings must not hide a front-matter fence - normalize
    # line endings and drop a leading BOM BEFORE looking for the fence.
    if text.startswith("﻿"):
        text = text[1:]
    return text.replace("\r\n", "\n").replace("\r", "\n")


def parse_front_matter(markdown: str) -> tuple[dict[str, str], str]:
    """Parse a *deliberately tiny* YAML-ish front-matter subset, NOT general YAML.

    Supported (only): a leading ``---`` fence line, then ``key: value`` lines, terminated by a
    ``---`` fence *line*. Authors use it to declare ``title:`` and ``identifiers:`` (see
    ``parse_identifiers``). Keeping the grammar tiny avoids hand-rolling a YAML parser
    (ADR-0014: hand-roll only the tiny core) while staying deterministic. CRLF/BOM tolerant.
    """
    text = _strip_bom_and_unify_eol(markdown)
    lines = text.split("\n")
    if not lines or lines[0].strip() != "---":
        return {}, text
    # Find the CLOSING fence as a full line (a bare '---'), not any '\n---' substring.
    close = None
    for i in range(1, len(lines)):
        if lines[i].strip() == "---":
            close = i
            break
    if close is None:
        return {}, text  # unterminated fence → treat as plain body, don't guess
    meta: dict[str, str] = {}
    for line in lines[1:close]:
        if not line.strip() or ":" not in line:
            continue
        key, _, value = line.partition(":")
        meta[key.strip()] = value.strip()
    body = "\n".join(lines[close + 1 :])
    return meta, body


def parse_identifiers(value: str) -> tuple[Identifier, ...]:
    """Parse a front-matter ``identifiers`` value: a comma-separated list of ``kind:value``
    (e.g. ``service-repo:payments-api, route:/checkout``). Unknown kinds are dropped (we never
    write an exact key the lookup adapter can't address). Deterministic + order-preserving-deduped.
    """
    out: list[Identifier] = []
    seen: set[str] = set()
    for token in value.split(","):
        token = token.strip()
        if not token or ":" not in token:
            continue
        kind, _, ident = token.partition(":")
        kind, ident = kind.strip(), ident.strip()
        if kind not in IDENTIFIER_KINDS or not ident:
            continue
        key = f"{kind}#{ident}"
        if key in seen:
            continue
        seen.add(key)
        out.append(Identifier(kind=kind, value=ident))
    return tuple(out)


def clean_markdown(markdown: str) -> str:
    """The text actually written to S3 and embedded by the KB: front matter stripped (it is
    metadata, not content) and normalized so the body SHA is stable across cosmetic edits."""
    _meta, body = parse_front_matter(markdown)
    return normalize(body)


def exact_evidence_text(doc: SourceDoc) -> str:
    """Return deterministic exact-match evidence from the indexed Markdown body.

    An Exact Match never answers; it is a ``related`` link (D-53). The row still carries the body
    as ``text``, because the reader (``src/adapters/dynamo/dynamo-exact-lookup.ts``) rejects a row
    without it. The row stays bounded and truncation is explicit (``MAX_EXACT_EVIDENCE_BYTES``).
    """
    body = clean_markdown(doc.content)
    encoded = body.encode("utf-8")
    if len(encoded) <= MAX_EXACT_EVIDENCE_BYTES:
        return body
    marker = _EXACT_EVIDENCE_TRUNCATION_MARKER.encode("utf-8")
    prefix = encoded[: MAX_EXACT_EVIDENCE_BYTES - len(marker)]
    # Dropping an incomplete final UTF-8 sequence is deterministic and keeps the size cap exact.
    return prefix.decode("utf-8", errors="ignore").rstrip() + _EXACT_EVIDENCE_TRUNCATION_MARKER


def s3_key_for(repo: str, path: str) -> str:
    """Deterministic, collision-free object key: ``gitlab/<repo>/<path>``. Repo is included so
    the same relative path in two repos does not overwrite (and so tombstoning is per-repo-doc)."""
    repo_clean = repo.strip("/")
    path_clean = path.lstrip("/")
    return f"{S3_PREFIX}/{repo_clean}/{path_clean}"


# Front-matter tokens that mean "this doc is deprecated" (case-insensitive value match).
_DEPRECATED_TRUE = {"true", "yes", "1", "deprecated"}
# Front-matter keys that may carry a last-modified date, most-specific first.
_DATE_KEYS = ("modified_at", "last_modified", "updated_at", "updated", "date")


def _front_matter_deprecated(meta: dict[str, str]) -> bool:
    """True when the doc declares deprecation in front matter (``deprecated: true`` or
    ``status: deprecated``). Emitted on EVERY doc (default False) so the retrieval filter keeps
    live docs - a doc MISSING the attribute could be dropped by a ``notEquals`` filter."""
    lowered = {k.lower(): str(v).strip().lower() for k, v in meta.items()}
    if lowered.get("deprecated", "") in _DEPRECATED_TRUE:
        return True
    return lowered.get("status", "") == "deprecated"


def is_exact_eligible(doc: SourceDoc) -> bool:
    """Whether a document may own an Exact Match row under the same deprecation policy as search."""
    meta, _body = parse_front_matter(doc.content)
    return not _front_matter_deprecated(meta) and bool(exact_evidence_text(doc).strip())


def _front_matter_modified_epoch(meta: dict[str, str]) -> int | None:
    """Best-effort last-modified epoch from an author-declared front-matter date. The GitLab files
    API returns no commit timestamp without an extra call, so this uses a declared date when present
    and returns None otherwise (never fabricated)."""
    lowered = {k.lower(): str(v).strip() for k, v in meta.items()}
    for key in _DATE_KEYS:
        raw = lowered.get(key)
        if raw:
            epoch = parse_epoch(raw)
            if epoch is not None:
                return epoch
    return None


def build_metadata(doc: SourceDoc) -> str:
    """Serialize the KB metadata file (``<file>.metadata.json``): ``source``, ``commit``,
    ``url``, ``title``, ``deprecated`` (always present, the retrieval filter key), ``modified_at``
    and ``identifiers``.

    ``identifiers`` is a filterable ``STRING_LIST`` of the declared front-matter identifiers as
    ``Identifier.key`` (``kind#value``), the exact-table key. It is absent when the document
    declares none (a string list needs 1 to 10 items) and holds the first
    ``MAX_METADATA_IDENTIFIERS``. The budget wins: identifiers are dropped from the end until the
    metadata file fits ``METADATA_MAX_BYTES``, so identifiers never quarantine a document.

    ``repo`` and ``path`` are absent on purpose: the 1 KB per-vector metadata cap fails the whole
    ingestion job, and ``url`` already holds both (D-44).
    """
    meta, _body = parse_front_matter(doc.content)
    attributes = {
        "source": "gitlab",
        "commit": doc.commit_sha,
        "url": doc.url,
        "title": doc.title,
        "deprecated": _front_matter_deprecated(meta),
        "modified_at": _front_matter_modified_epoch(meta),
    }
    identifiers = [i.key for i in doc.identifiers[:MAX_METADATA_IDENTIFIERS]]
    while True:
        metadata_json = serialize_metadata({**attributes, "identifiers": identifiers or None})
        if not identifiers or len(metadata_json.encode("utf-8")) <= METADATA_MAX_BYTES:
            return metadata_json
        identifiers.pop()
