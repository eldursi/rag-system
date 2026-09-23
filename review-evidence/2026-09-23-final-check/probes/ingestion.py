#!/usr/bin/env python3
"""Offline reproductions for the final ingestion review.

Run from the rag-system repository root:
    python3 review-evidence/2026-09-23-final-check/probes/ingestion.py

No AWS clients, network calls, or repository writes are used.
"""
from __future__ import annotations

import sys
import threading
from pathlib import Path


REPO = Path.cwd()
sys.path.insert(0, str(REPO / "ingestion"))

from gitlab_export import content, manifest  # noqa: E402
from gitlab_export.models import (  # noqa: E402
    Identifier,
    Manifest,
    ManifestEntry,
    SourceDoc,
    SourceListing,
)
from gitlab_export.sync import run_sync  # noqa: E402
from tests.fakes import FakeExactIndex, FakeGitLab, FakeKbSync, FakeStore  # noqa: E402


IDENT = Identifier("route", "/x")


def doc(body: str, commit: str = "c1") -> SourceDoc:
    return SourceDoc(
        path="a.md",
        repo="r",
        commit_sha=commit,
        content=body,
        url="https://git.example/r/a.md",
        title="A",
        identifiers=(IDENT,),
    )


def probe_partial_fetch_refresh() -> None:
    store = FakeStore()
    exact = FakeExactIndex()
    kb = FakeKbSync()
    run_sync(gitlab=FakeGitLab([doc("old evidence")]), store=store, exact=exact, kb=kb)

    key = content.s3_key_for("r", "a.md")
    result = run_sync(
        gitlab=FakeGitLab([], extra_seen=(key,)),
        store=store,
        exact=exact,
        kb=kb,
    )

    assert store.objects[key] == "old evidence\n"
    assert result.ingest_triggered is True
    assert kb.ingest_count == 2
    print("[partial-fetch]")
    print("stale_body_preserved=", store.objects[key].strip())
    print("partial_run_ingest_triggered=", result.ingest_triggered)
    print("kb_sync_trigger_count=", kb.ingest_count)


class BlockingStore(FakeStore):
    def __init__(self) -> None:
        super().__init__()
        self.block_older = False
        self.older_blocked = threading.Event()
        self.release_older = threading.Event()

    def put_text(self, key: str, body: str, content_type: str) -> None:
        if (
            self.block_older
            and threading.current_thread().name == "older-A"
            and key == "gitlab/r/a.md"
        ):
            self.older_blocked.set()
            if not self.release_older.wait(5):
                raise RuntimeError("timed out waiting to release older exporter")
        super().put_text(key, body, content_type)


def probe_overlap_rollback() -> None:
    store = BlockingStore()
    exact = FakeExactIndex()
    run_sync(
        gitlab=FakeGitLab([doc("v0", "c0")]),
        store=store,
        exact=exact,
        kb=FakeKbSync(),
    )
    store.block_older = True
    outcomes: list[str] = []
    errors: list[BaseException] = []

    def older() -> None:
        try:
            run_sync(
                gitlab=FakeGitLab([doc("older-v1", "c1")]),
                store=store,
                exact=exact,
                kb=FakeKbSync(),
            )
            outcomes.append("A")
        except BaseException as exc:  # make thread failures visible to the main probe
            errors.append(exc)

    thread = threading.Thread(target=older, name="older-A")
    thread.start()
    assert store.older_blocked.wait(2), "older exporter did not reach the write barrier"

    run_sync(
        gitlab=FakeGitLab([doc("newer-v2", "c2")]),
        store=store,
        exact=exact,
        kb=FakeKbSync(),
    )
    outcomes.append("B")
    store.release_older.set()
    thread.join(5)
    assert not thread.is_alive()
    assert not errors, errors

    final_manifest = manifest.deserialize_manifest(store.objects[manifest.MANIFEST_KEY])
    final_entry = final_manifest.entries["gitlab/r/a.md"]
    assert sorted(outcomes) == ["A", "B"]
    assert store.objects["gitlab/r/a.md"] == "older-v1\n"
    assert final_entry.commit_sha == "c1"
    assert exact.rows[IDENT.key].content == "older-v1"
    print("[overlap]")
    print("both_exporters_succeeded=", sorted(outcomes))
    print("final_body=", store.objects["gitlab/r/a.md"].strip())
    print("final_manifest_commit=", final_entry.commit_sha)
    print("final_exact_body=", exact.rows[IDENT.key].content)


def probe_exact_row_migration() -> None:
    current = doc("current evidence", "abc")
    key = content.s3_key_for(current.repo, current.path)
    body = content.clean_markdown(current.content)
    sidecar = content.build_sidecar(current)
    prior = Manifest(
        entries={
            key: ManifestEntry(
                path=current.path,
                s3_key=key,
                body_sha=content.content_sha(body),
                sidecar_sha=content.content_sha(sidecar),
                commit_sha=current.commit_sha,
                identifiers=current.identifiers,
            )
        }
    )
    plan = manifest.plan_sync(
        SourceListing(docs=(current,), seen_keys=frozenset({key})),
        prior,
    )
    reader_source = (REPO / "src/adapters/dynamo/dynamo-exact-lookup.ts").read_text()
    strict_reader_present = "item.exactEvidenceVersion !== 1" in reader_source

    assert plan.identifier_puts == ()
    assert plan.changed is False
    assert strict_reader_present
    print("[exact-migration-existing-table]")
    print("identifier_puts=", list(plan.identifier_puts))
    print("plan_changed=", plan.changed)
    print("strict_reader_rejects_unversioned_rows=", strict_reader_present)


if __name__ == "__main__":
    if not (REPO / "ingestion" / "gitlab_export").is_dir():
        raise SystemExit("run this script from the rag-system repository root")
    probe_partial_fetch_refresh()
    probe_overlap_rollback()
    probe_exact_row_migration()
