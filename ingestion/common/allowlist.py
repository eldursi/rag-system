"""The allowlist loader (D-121). The GitLab project list and the Confluence space list are JSON files
bundled in the deployment package (``allowed-projects.json``, ``allowed-spaces.json``), written at
synth time from CDK context. They are not Lambda env vars: env vars are capped at 4 KB in total,
and 960 project paths join to about 47 KB.

This is the trust boundary for ADR-0010 (index only approved sources). A missing, empty or malformed
file raises at cold start. There is no fallback that means "everything".

``load_allowlist`` returns the whole list so a caller can later hand a slice to one batch (ticket 69).
"""
from __future__ import annotations

import json
from pathlib import Path

# In the Lambda package this is /var/task: the folder that holds `common/` and the bundled files.
PACKAGE_ROOT = Path(__file__).resolve().parents[1]


def load_allowlist(filename: str, *, base_dir: Path | None = None) -> tuple[str, ...]:
    path = (PACKAGE_ROOT if base_dir is None else base_dir) / filename
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        raise RuntimeError(f"{filename} is missing from the deployment package (ADR-0010: no list, no export)") from None
    try:
        entries = json.loads(text)
    except ValueError:
        raise RuntimeError(f"{filename} is not valid JSON") from None
    if not isinstance(entries, list):
        raise RuntimeError(f"{filename} must be a JSON array of strings")
    if any(not isinstance(entry, str) or not entry.strip() for entry in entries):
        raise RuntimeError(f"{filename} must contain only non-empty strings")
    if not entries:
        raise RuntimeError(f"{filename} is empty: list the approved sources (ADR-0010)")
    return tuple(entry.strip() for entry in entries)
