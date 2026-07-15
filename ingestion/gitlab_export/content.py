"""Pure content helpers: normalization, SHA-gating hashes, a *constrained* front-matter
parser, the S3 key scheme, and the KB metadata sidecar.

Everything here is deterministic and import-free of AWS — it is the heart of invariant I1
(write only on real content change) and is exercised directly by tests/test_content.py.
"""
from __future__ import annotations

import hashlib
import json
from typing import Optional, Tuple

from common.metadata import parse_epoch, typed_attributes  # shared, source-agnostic (slice 5)

from .models import IDENTIFIER_KINDS, Identifier, SourceDoc

# Re-exported so existing callers/tests using content.typed_attributes / content.parse_epoch keep
# working; the implementations now live in the neutral common.metadata module (Codex Low).
__all__ = ["parse_epoch", "typed_attributes"]

# Object-key prefix in the S3 spine; the KB's S3 connector is scoped to this prefix.
S3_PREFIX = "gitlab"
SIDECAR_SUFFIX = ".metadata.json"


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


def content_sha(text: str) -> str:
    """sha256 hex of UTF-8 bytes. Inputs should already be normalized for stability."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _strip_bom_and_unify_eol(text: str) -> str:
    # A UTF-8 BOM or CRLF/CR endings must not hide a front-matter fence (Codex M6) — normalize
    # line endings and drop a leading BOM BEFORE looking for the fence.
    if text.startswith("﻿"):
        text = text[1:]
    return text.replace("\r\n", "\n").replace("\r", "\n")


def parse_front_matter(markdown: str) -> Tuple[dict[str, str], str]:
    """Parse a *deliberately tiny* YAML-ish front-matter subset, NOT general YAML.

    Supported (only): a leading ``---`` fence line, then ``key: value`` lines, terminated by a
    ``---`` fence *line*. Authors use it to declare ``title:`` and ``identifiers:`` (see
    ``parse_identifiers``). Keeping the grammar tiny avoids hand-rolling a YAML parser
    (invariant #14) while staying deterministic. CRLF/BOM tolerant (Codex M6).
    """
    text = _strip_bom_and_unify_eol(markdown)
    lines = text.split("\n")
    if not lines or lines[0].strip() != "---":
        return {}, text
    # Find the CLOSING fence as a full line (a bare '---'), not any '\n---' substring (Codex M6).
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


def s3_key_for(repo: str, path: str) -> str:
    """Deterministic, collision-free object key: ``gitlab/<repo>/<path>``. Repo is included so
    the same relative path in two repos does not overwrite (and so tombstoning is per-repo-doc)."""
    repo_clean = repo.strip("/")
    path_clean = path.lstrip("/")
    return f"{S3_PREFIX}/{repo_clean}/{path_clean}"


def sidecar_key(s3_key: str) -> str:
    # Bedrock S3 connector convention: metadata sidecar is "<object-key>.metadata.json".
    return s3_key + SIDECAR_SUFFIX


# Front-matter tokens that mean "this doc is deprecated" (case-insensitive value match).
_DEPRECATED_TRUE = {"true", "yes", "1", "deprecated"}
# Front-matter keys that may carry a last-modified date, most-specific first.
_DATE_KEYS = ("modified_at", "last_modified", "updated_at", "updated", "date")


def _front_matter_deprecated(meta: dict[str, str]) -> bool:
    """True when the doc declares deprecation in front matter (``deprecated: true`` or
    ``status: deprecated``). Emitted on EVERY doc (default False) so the retrieval filter keeps
    live docs — a doc MISSING the attribute could be dropped by a ``notEquals`` filter."""
    lowered = {k.lower(): str(v).strip().lower() for k, v in meta.items()}
    if lowered.get("deprecated", "") in _DEPRECATED_TRUE:
        return True
    return lowered.get("status", "") == "deprecated"


def _front_matter_modified_epoch(meta: dict[str, str]) -> Optional[int]:
    """Best-effort last-modified epoch from an author-declared front-matter date. The GitLab files
    API returns no commit timestamp without an extra call, so this uses a declared date when present
    and returns None otherwise (never fabricated). [Follow-up: enrich from the commit date.]"""
    lowered = {k.lower(): str(v).strip() for k, v in meta.items()}
    for key in _DATE_KEYS:
        raw = lowered.get(key)
        if raw:
            epoch = parse_epoch(raw)
            if epoch is not None:
                return epoch
    return None


def build_sidecar(doc: SourceDoc) -> str:
    """Serialize the KB metadata sidecar (``<file>.metadata.json``). Sorted keys + fixed separators
    so identical metadata always serializes to identical bytes (I1 — the sidecar SHA must be stable).

    Freshness metadata (slice 5): ``deprecated`` (always present, for retrieval de-emphasis) and
    ``modified_at`` (best-effort epoch, for recency filtering + slice 6's in-context dates).
    """
    meta, _body = parse_front_matter(doc.content)
    attributes = {
        "source": "gitlab",
        "repo": doc.repo,
        "path": doc.path,
        "commit": doc.commit_sha,
        "url": doc.url,
        "title": doc.title,
        "deprecated": _front_matter_deprecated(meta),
        "modified_at": _front_matter_modified_epoch(meta),
    }
    return json.dumps({"metadataAttributes": typed_attributes(attributes)}, sort_keys=True, separators=(",", ":"))
