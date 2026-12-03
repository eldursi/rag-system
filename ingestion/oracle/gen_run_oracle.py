"""Python decision oracle for the TypeScript import run (ticket 04).

Runs about 30 scenario sequences through the Python ``import_batch``, the checkpoint claim and repair, and
``cleanup_removed_content``, over in-memory fake sources and the in-memory stores of ``ingestion/tests/support``.
It writes the DECISIONS (not the bytes; D2) to ``ingestion/fixtures/oracle/run.json``: per step the status, the
object keys written, removed and marked deprecated, the saved state (entries, held-back documents, unreadable
projects, cursors), the source calls and the result counters. The TypeScript test
``ingestion/tests/run-oracle.test.ts`` runs the same scenarios through ``ingestion/core`` and expects the same
decisions, so the fixture works without Python. Run once from the repo root:

    python3 ingestion/oracle/gen_run_oracle.py

Step kinds (``kind``):
  all      every scope of the step's allowlist is called until ``done``, then the cleanup (tests/support/runs.import_all)
  call     1 ``import_batch`` call on ``scope`` under a fresh claim; a claim left by a crashed call has expired
  cleanup  1 ``cleanup_removed_content`` call (``limit`` entries at most)
  corrupt  the checkpoint of ``scope`` is replaced by text that is not JSON (no call)
Faults inside a step: ``waitAt`` (the first read of that path or page id asks for a 900 s wait),
``crashOnPut`` (the write of that object key kills the call), ``checkpointEvery`` with ``stopAfter`` (the call
stops at the time margin after the first checkpoint step).

Deleted with the rest of the Python ingestion in ticket 06; the fixture stays.
"""
from __future__ import annotations

import hashlib
import json
import pathlib
import sys

INGESTION = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(INGESTION))

from common import engine  # noqa: E402
from common.checkpoint_claim import claim_checkpoint  # noqa: E402
from common.cleanup_removed_content import cleanup_removed_content  # noqa: E402
from common.engine import ListingUnavailable, readable_text  # noqa: E402
from common.import_worker import repairer  # noqa: E402
from common.retry import WaitRequired  # noqa: E402
from confluence_import.adapter import ConfluenceAdapter  # noqa: E402
from confluence_import.models import ConfluencePage, PageSummary  # noqa: E402
from gitlab_import.adapter import GitLabAdapter  # noqa: E402
from gitlab_import.gitlab_client import in_scope  # noqa: E402
from gitlab_import.models import Diff, GitLabFile, ProjectHead, SourceDoc  # noqa: E402
from tests.support.runs import SourceUnavailable, import_all  # noqa: E402
from tests.support.stores import Store, stored_state  # noqa: E402

OUT = INGESTION / "fixtures" / "oracle" / "run.json"
WEB = "https://gitlab.example.com/x"
TOO_BIG = "x" * (engine.MAX_DOCUMENT_BYTES + 1)


class Crash(Exception):
    """The Lambda call is killed here."""


def blob(raw) -> str:
    return hashlib.sha256(raw if isinstance(raw, bytes) else raw.encode("utf-8")).hexdigest()


def raw_of(value):
    """A scenario file value: text, ``{"hex": "ff"}`` for bytes, or ``{"big": true}`` for a file over 1 MB."""
    if isinstance(value, dict):
        return "x" * (engine.MAX_DOCUMENT_BYTES + 1) if value.get("big") else bytes.fromhex(value["hex"])
    return value


# --- fake sources, described by plain data -------------------------------------------------------

class MultiGitLab:
    def __init__(self, spec, wait_at):
        self.spec, self.wait_at = spec, wait_at
        self.projects = tuple(spec["scopes"])
        self.calls: list[str] = []

    def in_scope(self, path):
        return in_scope(path)

    def _p(self, project):
        return self.spec["projects"][project]

    def head(self, project):
        self.calls.append(f"head:{project}")
        p = self._p(project)
        if p.get("failing"):
            raise ListingUnavailable(f"GitLab API 503 for {project}")
        return ProjectHead(p.get("branch", "main"), p["sha"], WEB)

    def compare(self, project, from_sha, to_sha):
        self.calls.append(f"compare:{project}:{from_sha}:{to_sha}")
        diffs = self._p(project).get("diffs")
        if diffs is None:
            return None
        return tuple(Diff(d["old"], d["new"], renamed_file=d.get("renamed", False), deleted_file=d.get("deleted", False)) for d in diffs)

    def list_tree(self, project, head):
        self.calls.append(f"tree:{project}")
        return tuple(GitLabFile(project, path, blob(raw_of(c)), head.branch, WEB, head.sha)
                     for path, c in self._p(project)["files"].items() if self.in_scope(path))

    def read_file(self, file):
        self.calls.append(f"read:{file.repo}:{file.path}")
        if self.wait_at == file.path:
            self.wait_at = None
            raise WaitRequired(900)
        p = self._p(file.repo)
        if file.path in p.get("unreadable", []) or file.path not in p["files"]:
            return None  # a compare can name a path the tree no longer has: it reads as unread
        raw = raw_of(p["files"][file.path])
        text = readable_text(raw if isinstance(raw, bytes) else raw.encode("utf-8"), file.repo, file.path, blob(raw))
        return SourceDoc(file.path, file.repo, file.commit, text, f"{WEB}/-/blob/main/{file.path}", file.path, blob_id=blob(raw))


class SpecConfluence:
    def __init__(self, spec, wait_at):
        self.spec, self.wait_at = spec, wait_at
        self.spaces = tuple(spec["spaces"])
        self.calls: list[str] = []
        self.pages = {s: [self._page(s, p) for p in pages] for s, pages in spec["pages"].items()}

    @staticmethod
    def _page(space, p):
        pid = str(p["id"])
        body = p.get("body")
        return ConfluencePage(
            space=space, page_id=pid, title=p.get("title", f"Page {pid}"), version=p.get("version", 1),
            url=f"https://x.atlassian.net/wiki/spaces/{space}/pages/{pid}",
            body_html=f"<p>{pid} v{p.get('version', 1)}</p>" if body is None else (TOO_BIG if body == "TOO_BIG" else body),
            updated_at="", deprecated=p.get("deprecated", False), parent_id=p.get("parent", "p0"),
        )

    def space_id(self, space):
        self.calls.append(f"spaceId:{space}")
        return f"id-{space}"

    def list_space(self, space, space_id):
        self.calls.append(f"list:{space}")
        if space in self.spec.get("failing", []):
            raise ListingUnavailable("Confluence API 503")
        return [PageSummary(p.space, p.page_id, p.version, p.parent_id, p.title, p.deprecated) for p in self.pages.get(space, [])]

    def read_page(self, summary):
        self.calls.append(f"read:{summary.space}:{summary.page_id}")
        if self.wait_at == summary.page_id:
            self.wait_at = None
            raise WaitRequired(900)
        if summary.page_id in self.spec.get("unread", []):
            return None
        return next(p for p in self.pages[summary.space] if p.page_id == summary.page_id)


class OracleStore(Store):
    """The in-memory store; a write of ``crash_on_put`` kills the call after the object was written."""

    crash_on_put = None

    def put(self, key, body):
        super().put(key, body)
        if key == self.crash_on_put:
            self.crash_on_put = None
            raise Crash(key)


# --- running a scenario --------------------------------------------------------------------------

def adapter_for(scenario, step):
    if scenario["source"] == "gitlab":
        source = MultiGitLab(step["gitlab"], step.get("waitAt"))
        return GitLabAdapter(source), source
    source = SpecConfluence(step["confluence"], step.get("waitAt"))
    return ConfluenceAdapter(source), source


def result_of(r):
    return {"written": r.written, "markedRemoved": r.marked_removed, "importComplete": r.import_complete,
            "incomplete": r.incomplete, "excluded": r.excluded, "unreadable": r.unreadable}


def decisions(store, adapter, before_puts, before_deletes):
    try:
        state = stored_state(store, adapter)
    except engine.StateCorruptError:  # a corrupt checkpoint has no state to report
        state = engine.ImportCheckpoint()
    deprecated = []
    for key, body in store.objects.items():
        if key.endswith(".metadata.json"):
            flag = json.loads(body).get("metadataAttributes", {}).get("deprecated", {}).get("value", {}).get("booleanValue")
            if flag:
                deprecated.append(key)
    return {
        "puts": sorted(set(store.puts[before_puts:])),
        "deletes": sorted(set(store.deletes[before_deletes:])),
        "objects": sorted(store.objects),
        "deprecated": sorted(deprecated),
        "entries": sorted(state.entries),
        "excluded": {k: v.reason for k, v in sorted(state.excluded.items())},
        "unreadable": {k: v.last_good_sync for k, v in sorted(state.unreadable.items())},
        "cursors": {k: dict(sorted(v.items())) for k, v in sorted(state.cursors.items())},
    }


def run_step(scenario, store, step, number):
    adapter, source = adapter_for(scenario, step)
    store.crash_on_put = step.get("crashOnPut")
    puts, deletes = len(store.puts), len(store.deletes)
    out = {"kind": step["kind"], "error": None, "status": None, "waitSeconds": None, "result": None, "unrepaired": None}
    last_sync = step.get("lastSync", "")
    try:
        if step["kind"] == "all":
            out["result"] = result_of(import_all(adapter, store, last_sync=last_sync))
        elif step["kind"] == "call":
            scope = step["scope"]
            claim = claim_checkpoint(store.checkpoints, scope, f"call-{number}", "2999-01-01T00:00:00Z", stopped=lambda _: True)
            if claim.needs_repair:
                claim.repair(repairer(adapter, store, claim, lambda: None))
            fetched = lambda: sum(1 for c in source.calls if c.startswith("read:"))  # noqa: E731
            stop_after = step.get("stopAfter")
            batch = engine.import_batch(
                adapter, store, scope, claim, lambda: None, last_sync=last_sync,
                checkpoint_every=step.get("checkpointEvery", engine.CHECKPOINT_EVERY_DOCUMENTS),
                should_stop=(lambda: fetched() >= stop_after) if stop_after else (lambda: False))
            out["status"] = batch.status
            out["waitSeconds"] = getattr(batch, "wait_seconds", None) if batch.status == "wait" else None
            if batch.status == "done":
                out["result"] = result_of(batch.result)
        elif step["kind"] == "cleanup":
            done = cleanup_removed_content(adapter, store.checkpoints, store, lambda: None, step.get("limit", 500),
                                           lambda: False, f"cleanup-{number}", "2999-01-01T00:00:00Z")
            out["status"], out["unrepaired"] = done["status"], done["unrepaired"]
        elif step["kind"] == "corrupt":
            body, etag = store.checkpoints.read(step["scope"])
            store.checkpoints.objects[step["scope"]] = (b"{not json", etag)
    except SourceUnavailable:
        out["error"] = "SourceUnavailable"
    except engine.StateCorruptError:
        out["error"] = "StateCorruptError"
    except Crash:
        out["error"] = "Crash"
    out["calls"] = source.calls
    out.update(decisions(store, adapter, puts, deletes))
    return out


def run_scenario(scenario):
    store = OracleStore()
    return [run_step(scenario, store, step, n) for n, step in enumerate(scenario["steps"], 1)]


# --- scenario builders ---------------------------------------------------------------------------

def gl(sha="s1", files=None, diffs=None, unreadable=(), branch="main", scopes=("p",), failing=(), **more):
    """A GitLab step source: every scope in ``scopes`` has the same ``files`` unless ``more`` names it."""
    projects = {}
    for s in scopes:
        projects[s] = {"branch": branch, "sha": sha, "files": dict(files or {}), "diffs": diffs,
                       "unreadable": list(unreadable), "failing": s in failing}
    for name, project in more.items():
        projects[name.replace("_", "/")].update(project)
    return {"scopes": list(scopes), "projects": projects}


def diff(path, new=None, renamed=False, deleted=False):
    return {"old": path, "new": new or path, "renamed": renamed, "deleted": deleted}


def page(pid, **kw):
    return {"id": pid, **kw}


def cf(pages, spaces=None, failing=(), unread=()):
    return {"spaces": list(spaces or sorted(pages)), "pages": pages, "failing": list(failing), "unread": list(unread)}


def step(kind, source, **kw):
    return {"kind": kind, **source, **kw}


def G(kind, spec, **kw):
    return {"kind": kind, "gitlab": spec, **kw}


def C(kind, spec, **kw):
    return {"kind": kind, "confluence": spec, **kw}


BAD = {"hex": "fffe206e6f74"}  # not UTF-8
ABC = {"a.md": "# a", "b.md": "# b", "c.md": "# c"}
FIVE = {str(i): None for i in range(5)}


def scenarios():
    s = []

    def add(name, source, steps):
        s.append({"name": name, "source": source, "steps": steps})

    # GitLab
    add("gitlab first import walks the tree", "gitlab", [G("all", gl(files=ABC))])
    add("gitlab unchanged project reads only its head", "gitlab", [G("all", gl(files=ABC)), G("all", gl(files=ABC))])
    add("gitlab compare edits deletes and renames", "gitlab", [
        G("all", gl(files=ABC)),
        G("all", gl("s2", {"a.md": "# a v2", "d.md": "# c"}, [diff("a.md"), diff("b.md", deleted=True), diff("c.md", "d.md", renamed=True)])),
    ])
    add("gitlab failed compare walks the tree and fetches changed blobs", "gitlab", [
        G("all", gl(files=ABC)), G("all", gl("s2", {"a.md": "# a v2", "b.md": "# b"})),
    ])
    add("gitlab renamed default branch walks the tree", "gitlab", [
        G("all", gl(files=ABC)), G("all", gl("s2", ABC, [], branch="trunk")),
    ])
    add("gitlab compare at 500 paths is used", "gitlab", [
        G("all", gl(files={"f0.md": "# f0"})),
        G("all", gl("s2", {"f0.md": "# f0"}, [diff(f"f{i}.md") for i in range(500)])),
    ])
    add("gitlab compare over 500 paths walks the tree", "gitlab", [
        G("all", gl(files={"f0.md": "# f0"})),
        G("all", gl("s2", {"f0.md": "# f0"}, [diff(f"f{i}.md") for i in range(501)])),
    ])
    scope_files = {"docs/a.md": "# a", "docs/s.txt": "s", "docs/img.png": "png"}
    add("gitlab non md changes fetch nothing", "gitlab", [
        G("all", gl(files=scope_files)),
        G("all", gl("s2", {**scope_files, "docs/notes.markdown": "# n"}, [diff("docs/img.png"), diff("docs/s.txt"), diff("docs/notes.markdown")])),
    ])
    add("gitlab rename to an md name fetches the new path", "gitlab", [
        G("all", gl(files=scope_files)),
        G("all", gl("s2", {"docs/a.md": "# a", "docs/s.md": "# s"}, [diff("docs/s.txt", "docs/s.md", renamed=True)])),
    ])
    add("gitlab rename removes the old path", "gitlab", [
        G("all", gl(files=scope_files)),
        G("all", gl("s2", {"docs/b.md": "# a"}, [diff("docs/a.md", "docs/b.md", renamed=True)])),
    ])
    add("gitlab rename to a non md name removes the document", "gitlab", [
        G("all", gl(files=scope_files)),
        G("all", gl("s2", {"docs/a.txt": "# a"}, [diff("docs/a.md", "docs/a.txt", renamed=True)])),
    ])
    add("gitlab unread file keeps the old sha and the next run retries", "gitlab", [
        G("all", gl(files=ABC)),
        G("all", gl("s2", {**ABC, "a.md": "# a v2"}, [diff("a.md")], unreadable=["a.md"])),
        G("all", gl("s3", {**ABC, "a.md": "# a v2"}, [diff("a.md")])),
    ])
    add("gitlab file deleted at the source is removed", "gitlab", [
        G("all", gl(files=ABC)), G("all", gl("s2", {"a.md": "# a", "b.md": "# b"}, [diff("c.md", deleted=True)])),
    ])
    add("gitlab held back then fixed", "gitlab", [
        G("all", gl(files={"good.md": "# g", "bad.md": "# old"})),
        G("all", gl("s2", {"good.md": "# g2", "bad.md": BAD})),
        G("all", gl("s3", {"good.md": "# g2", "bad.md": BAD})),
        G("all", gl("s4", {"good.md": "# g2", "bad.md": "# fixed"})),
    ])
    add("gitlab file over 1 MB is held back", "gitlab", [G("all", gl(files={"big.md": {"big": True}, "ok.md": "# ok"}))])
    add("gitlab held back file deleted at the source leaves the state", "gitlab", [
        G("all", gl(files={"good.md": "# g", "bad.md": BAD})), G("all", gl("s2", {"good.md": "# g"})),
    ])
    add("gitlab withdrawn: held back newer version marks the old object deprecated", "gitlab", [
        G("all", gl(files={"a.md": "# a", "bad.md": "# v1"})),
        G("all", gl("s2", {"a.md": "# a", "bad.md": BAD}, [diff("bad.md")])),
    ])
    add("gitlab unreadable project keeps its documents", "gitlab", [
        G("all", gl(files={"a.md": "# a"}, scopes=("p", "q")), lastSync="2026-11-17T03:00:00Z"),
        G("all", gl("s2", {"a.md": "# a v2"}, scopes=("p", "q"), failing=("q",)), lastSync="2026-11-18T03:00:00Z"),
        G("all", gl("s2", {"a.md": "# a v2"}, scopes=("p", "q"), failing=("q",)), lastSync="2026-11-19T03:00:00Z"),
        G("all", gl("s3", {"a.md": "# a v3"}, scopes=("p", "q")), lastSync="2026-11-20T03:00:00Z"),
    ])
    add("gitlab every project failing fails closed", "gitlab", [
        G("all", gl(files={"a.md": "# a"}, scopes=("p", "q"))),
        G("all", gl("s2", {}, scopes=("p", "q"), failing=("p", "q"))),
    ])
    add("gitlab project leaving the allowlist is cleaned up", "gitlab", [
        G("all", gl(files={"a.md": "# a", "b.md": "# b"}, scopes=("p", "q"))),
        G("all", gl(files={"a.md": "# a", "b.md": "# b"}, scopes=("p",))),
    ])
    add("gitlab cleanup in 2 calls", "gitlab", [
        G("all", gl(files=ABC, scopes=("p", "q"))),
        G("cleanup", gl(files=ABC, scopes=("p",)), limit=2),
        G("cleanup", gl(files=ABC, scopes=("p",)), limit=2),
        G("cleanup", gl(files=ABC, scopes=("p",)), limit=2),
    ])
    many = {f"d{i}.md": f"# {i}" for i in range(7)}
    add("gitlab more resumes at the checkpoint", "gitlab", [
        G("call", gl(files=many), scope="p", checkpointEvery=3, stopAfter=3),
        G("call", gl(files=many), scope="p"),
    ])
    add("gitlab wait saves progress and resumes", "gitlab", [
        G("call", gl(files=many), scope="p", checkpointEvery=2, waitAt="d4.md"),
        G("call", gl(files=many), scope="p", checkpointEvery=2),
    ])
    add("gitlab crash between body and metadata is repaired", "gitlab", [
        G("call", gl(files=ABC), scope="p", crashOnPut="gitlab/p/b.md.metadata.json"),
        G("call", gl(files={"a.md": "# a", "c.md": "# c"}), scope="p"),
    ])
    add("gitlab corrupt checkpoint refuses the call", "gitlab", [
        G("all", gl(files=ABC)),
        G("corrupt", gl(files=ABC), scope="p"),
        G("all", gl("s2", {}, [diff("a.md", deleted=True)])),
    ])

    # Confluence
    five = {"ENG": [page(i) for i in "12345"], "OPS": []}
    add("confluence first import and unchanged run", "confluence", [C("all", cf(five)), C("all", cf(five))])
    add("confluence only changed pages are fetched", "confluence", [
        C("all", cf(five)),
        C("all", cf({"ENG": [page("1", version=2), page("2", parent="p9"), page("3", title="New"), page("4"), page("5")], "OPS": []})),
    ])
    add("confluence page moved between spaces is re-keyed", "confluence", [
        C("all", cf(five)),
        C("all", cf({"ENG": [page(i) for i in "1234"], "OPS": [page("5")]})),
    ])
    add("confluence page missing from every space is removed", "confluence", [
        C("all", cf(five)), C("all", cf({"ENG": [page(i) for i in "1234"], "OPS": []})),
    ])
    add("confluence label flip refetches the page", "confluence", [
        C("all", cf(five)),
        C("all", cf({"ENG": [page("1", deprecated=True)] + [page(i) for i in "2345"], "OPS": []})),
        C("all", cf({"ENG": [page("1", deprecated=True)] + [page(i) for i in "2345"], "OPS": []})),
        C("all", cf(five)),
    ])
    add("confluence page over 1 MB is held back until its version changes", "confluence", [
        C("all", cf({"ENG": [page("42", version=3, body="TOO_BIG")]})),
        C("all", cf({"ENG": [page("42", version=3, body="TOO_BIG")]})),
        C("all", cf({"ENG": [page("42", version=4, body="<p>small</p>")]})),
    ])
    add("confluence unreadable space keeps its pages", "confluence", [
        C("all", cf({"OK": [page("1")], "GONE": [page("2")]}), lastSync="2026-11-17T03:00:00Z"),
        C("all", cf({"OK": [page("1", version=2)], "GONE": [page("2")]}, failing=["GONE"]), lastSync="2026-11-18T03:00:00Z"),
    ])
    add("confluence every space failing fails closed", "confluence", [
        C("all", cf(five)), C("all", cf(five, failing=["ENG", "OPS"])),
    ])
    seven = {"BIG": [page(i) for i in range(1, 8)]}
    add("confluence more keeps the cursor until the space is done", "confluence", [
        C("call", cf(seven), scope="BIG", checkpointEvery=4, stopAfter=4),
        C("call", cf(seven), scope="BIG"),
    ])
    add("confluence wait on a page saves progress", "confluence", [
        C("call", cf(seven), scope="BIG", checkpointEvery=2, waitAt="5"),
        C("call", cf(seven), scope="BIG", checkpointEvery=2),
    ])
    add("confluence unread page keeps the prior cursor", "confluence", [
        C("all", cf({"ENG": [page("1"), page("2")]})),
        C("all", cf({"ENG": [page("1", version=2), page("2", version=2, deprecated=True)]}, unread=["2"])),
    ])
    return s


def main():
    out = []
    for scenario in scenarios():
        out.append({"name": scenario["name"], "source": scenario["source"], "steps": scenario["steps"],
                    "expected": run_scenario(scenario)})
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8")
    print(f"{len(out)} scenarios, {sum(len(s['steps']) for s in out)} steps -> {OUT}")


if __name__ == "__main__":
    main()
