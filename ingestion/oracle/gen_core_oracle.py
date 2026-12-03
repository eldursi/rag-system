"""Python decision oracle for the TypeScript ingestion core (ticket 02).

Runs a fixed set of input cases through the PURE Python functions and writes the DECISIONS they make
(not their bytes; D2) to ``ingestion/fixtures/oracle/core.json``. The TypeScript test
``ingestion/tests/core-oracle.test.ts`` feeds the same inputs to ``ingestion/core`` and expects the same
decisions, so the fixture works without Python. Run once from the repo root:

    python3 ingestion/oracle/gen_core_oracle.py

Deleted with the rest of the Python ingestion in ticket 06; the fixture stays.
"""
from __future__ import annotations

import datetime as _dt
import json
import pathlib
import sys

INGESTION = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(INGESTION))

from common import engine, metadata  # noqa: E402
from common.engine import Changes, ExcludedDocument, ImportCheckpoint, UnreadableProjectOrSpace  # noqa: E402
from confluence_import import content as confluence  # noqa: E402
from confluence_import.adapter import ConfluenceAdapter  # noqa: E402
from confluence_import.models import ConfluencePage  # noqa: E402
from gitlab_import import content as gitlab  # noqa: E402
from gitlab_import.adapter import GitLabAdapter, document_for  # noqa: E402
from gitlab_import.gitlab_client import _title_for, in_scope  # noqa: E402
from gitlab_import.models import SourceDoc  # noqa: E402

OUT = INGESTION / "fixtures" / "oracle" / "core.json"


def attributes(text: str) -> dict:
    """The decision a metadata file carries: its typed attributes, without the byte form."""
    return json.loads(text).get("metadataAttributes", {})


def kept(text: str, key: str = "identifiers") -> list[str]:
    return attributes(text).get(key, {}).get("value", {}).get("stringListValue", [])


# --- metadata -----------------------------------------------------------------------------------

def title_near_budget(char: str, target: int) -> str:
    """A title whose Python metadata file is ``target`` bytes or just under, padded with ``char``."""
    title = ""
    while len(metadata.serialize_metadata({"title": title + char}).encode("utf-8")) <= target:
        title += char
    return title


METADATA_CASES = [
    {"name": "every value type", "attributes": {"s": "x", "flag": True, "n": 123, "list": ["a", "b"], "missing": None}},
    {"name": "empty list is a list", "attributes": {"title": "T", "list": []}},
    {"name": "too many keys", "attributes": {f"k{i}": True for i in range(31)}},
    {"name": "30 keys", "attributes": {f"k{i}": True for i in range(30)}},
    {"name": "ascii title at 921 bytes", "attributes": {"title": title_near_budget("a", 921)}},
    {"name": "ascii title at 922 bytes", "attributes": {"title": title_near_budget("a", 922)}},
    # Python writes a non-ASCII character as a 6-byte \\uXXXX escape; TypeScript writes its UTF-8 bytes.
    {"name": "2-byte title at the Python budget", "attributes": {"title": title_near_budget("é", 921)}},
    {"name": "3-byte title just over the Python budget", "attributes": {"title": title_near_budget("–", 921) + "–"}},
]
FIT_CASES = [
    {"name": "fits whole", "attributes": {"title": "T"}, "list": ["a#1", "b#2"]},
    {"name": "byte overflow drops from the end", "attributes": {"title": "T"},
     "list": [f"service-repo#{'x' * 80}-{n}" for n in range(10)]},
    {"name": "over budget without the list", "attributes": {"title": "T" * 950}, "list": ["a#1"]},
    {"name": "non-ASCII items", "attributes": {"title": "T"}, "list": [f"route#/ü{'ä' * 60}-{n}" for n in range(10)]},
]
BUDGET_TEXTS = [
    {"name": "not JSON", "text": '{"metadataAttributes": '},
    {"name": "null attributes", "text": '{"metadataAttributes": null}'},
    {"name": "list attributes", "text": '{"metadataAttributes": [1, 2]}'},
    {"name": "array file", "text": "[]"},
    {"name": "flat value", "text": '{"metadataAttributes": {"title": "T"}}'},
    {"name": "untyped value", "text": '{"metadataAttributes": {"title": {"type": "STRING"}}}'},
    {"name": "no attributes key", "text": '{"other": 1}'},
    {"name": "typed", "text": '{"metadataAttributes": {"title": {"value": {"type": "STRING", "stringValue": "T"}}}}'},
]
DEPRECATE_TEXTS = [
    {"name": "typed file", "text": metadata.serialize_metadata({"title": "T", "deprecated": False})},
    {"name": "no attributes", "text": '{"t":"x/a.md"}'},
    {"name": "already deprecated", "text": metadata.serialize_metadata({"title": "T", "deprecated": True})},
]

EPOCHS = [
    "2024-06-01T00:00:00Z", "2024-06-01", "2024-06-01T02:00:00+02:00", "2024-06-01T00:00:00",
    "2024-06-01T00:00:00.999Z", " 2024-06-01T10:20:30Z ", "2024-06-01T00:00:00-05:30", "2024-02-30",
    "2024-13-01", "not-a-date", "", "June 1 2024", "2024-06-01T25:00:00Z", "2024-06-01 10:00",
]

UTC_MILLIS = [0, 1764756000999, 1764756000000, 1763539204123, 4102444799999]

# --- GitLab content -----------------------------------------------------------------------------

GITLAB_CASES = [
    {"name": "plain", "content": "# Title\nhello", "path": "docs/a.md"},
    {"name": "crlf and trailing space", "content": "# Title\r\nhello world  \r\n\r\n\r\n", "path": "a.md"},
    {"name": "front matter title", "content": "---\ntitle: Deploy Runbook\n---\n# Deploy\nsteps", "path": "a.md"},
    {"name": "crlf front matter", "content": "---\r\ntitle: X\r\n---\r\n# body", "path": "a.md"},
    {"name": "bom front matter", "content": "﻿---\ntitle: Y\n---\nbody", "path": "a.md"},
    {"name": "unterminated fence", "content": "---\ntitle: x\n# no closing fence", "path": "a.md"},
    {"name": "horizontal rule in body", "content": "---\ntitle: Z\n---\nintro\n---\nmore", "path": "a.md"},
    {"name": "empty body", "content": "\n\n  \n", "path": "dir/empty.md"},
    {"name": "lines without colon", "content": "---\njunk\ntitle:  spaced : value \n\n---\nb", "path": "a.md"},
    {"name": "deprecated true", "content": "---\ndeprecated: TRUE\n---\nbody", "path": "a.md"},
    {"name": "deprecated yes", "content": "---\nDeprecated: yes\n---\nbody", "path": "a.md"},
    {"name": "status deprecated", "content": "---\nstatus: Deprecated\n---\nbody", "path": "a.md"},
    {"name": "deprecated false", "content": "---\ndeprecated: no\nstatus: live\n---\nbody", "path": "a.md"},
    {"name": "updated date", "content": "---\nupdated: 2024-06-01\n---\nbody", "path": "a.md"},
    {"name": "date key order", "content": "---\ndate: 2020-01-01\nmodified_at: 2024-06-01T00:00:00Z\n---\nb", "path": "a.md"},
    {"name": "garbage date falls through", "content": "---\nupdated_at: soon\ndate: 2024-06-01\n---\nb", "path": "a.md"},
    {"name": "only garbage date", "content": "---\nupdated: soon\n---\nb", "path": "a.md"},
    {"name": "heading title", "content": "intro\n# Heading  \nmore", "path": "x/y.md"},
    {"name": "level 2 heading", "content": "## Not level 1", "path": "x/y.md"},
    {"name": "known and unknown identifiers",
     "content": "---\nidentifiers: service-repo:payments, route:/checkout, bogus:thing, nocolon, route:\n---\nb", "path": "a.md"},
    {"name": "duplicate identifiers", "content": "---\nidentifiers: jira-key:ABC-1, jira-key:ABC-1, feature-flag:new\n---\nb",
     "path": "a.md"},
    {"name": "12 identifiers",
     "content": "---\nidentifiers: " + ", ".join(f"jira-key:ABC-{n}" for n in range(1, 13)) + "\n---\nb", "path": "a.md"},
    {"name": "near budget identifiers",
     "content": "---\ntitle: Token Audience Mismatch (AUTH-4031): Diagnosis, Mitigation and Escalation Runbook\nidentifiers: "
     + ", ".join(f"service-repo:company/platform/core-services/svc-{n:02d}" for n in range(10)) + "\n---\nb",
     "repo": "company/platform/core-services/identity/auth-platform",
     "path": "documentation/operations/runbooks/incidents/authentication/token-audience-mismatch-auth-4031.md"},
    {"name": "multi-byte title near budget",
     "content": "---\ntitle: " + "é" * 120 + "\nidentifiers: jira-key:ABC-1\n---\nb", "path": "a.md"},
    {"name": "over budget title", "content": "---\ntitle: " + "T" * 900 + "\nidentifiers: jira-key:ABC-1\n---\nb", "path": "a.md"},
    {"name": "upper case extension", "content": "b", "path": "docs/A.MD"},
    {"name": "not markdown", "content": "b", "path": "docs/a.txt"},
    {"name": "slashes in repo and path", "content": "b", "repo": "/team/repo/", "path": "/docs/x.md"},
]


def gitlab_decision(case: dict) -> dict:
    repo = case.get("repo", "g/r")
    meta, body = gitlab.parse_front_matter(case["content"])
    identifiers = gitlab.parse_identifiers(meta["identifiers"]) if "identifiers" in meta else ()
    title = _title_for(meta, body, case["path"])
    doc = SourceDoc(case["path"], repo, "c" * 40, case["content"], f"https://gitlab.example.com/{repo}/-/blob/main/{case['path']}",
                    title, identifiers)
    text = gitlab.build_metadata(doc)
    return {
        "meta": meta, "body": body, "identifiers": [i.key for i in identifiers], "title": title,
        "normalize": gitlab.normalize(case["content"]), "cleanMarkdown": gitlab.clean_markdown(case["content"]),
        "key": gitlab.s3_key_for(repo, case["path"]), "inScope": in_scope(case["path"]),
        "metadata": attributes(text), "kept": kept(text), "budget": metadata.check_budget(text),
    }


# --- Confluence content -------------------------------------------------------------------------

CONFLUENCE_CASES = [
    {"name": "plain", "page": {"space": "ENG", "page_id": "1", "title": "Runbook", "version": 3, "body_html": "<p>x</p>"}},
    {"name": "escaped title", "page": {"space": "ENG", "page_id": "2", "title": "Deploy <prod> & \"roll\" 'back'", "version": 1,
                                        "body_html": "<table></table>"}},
    {"name": "body starts with heading", "page": {"space": "OPS", "page_id": "7", "title": "Runbook", "version": 1,
                                                   "body_html": "  <h1>Runbook</h1><p>Restart.</p>"}},
    {"name": "deprecated with date", "page": {"space": "ENG", "page_id": "9", "title": "Old", "version": 5, "body_html": "",
                                               "updated_at": "2024-06-01T00:00:00.000Z", "deprecated": True}},
    {"name": "garbage date", "page": {"space": "ENG", "page_id": "10", "title": "T", "version": 1, "body_html": "",
                                       "updated_at": "yesterday"}},
]


def confluence_decision(case: dict) -> dict:
    p = case["page"]
    page = ConfluencePage(space=p["space"], page_id=p["page_id"], title=p["title"], version=p["version"],
                          url=f"https://x.atlassian.net/wiki/spaces/{p['space']}/pages/{p['page_id']}", body_html=p["body_html"],
                          updated_at=p.get("updated_at", ""), deprecated=p.get("deprecated", False))
    text = confluence.build_page_metadata(page)
    return {"pageText": confluence.page_text(page), "key": confluence.page_key(page), "metadata": attributes(text),
            "budget": metadata.check_budget(text)}


# --- Engine: checkpoint plan and next state ---------------------------------------------------------

def gdoc(spec: dict) -> SourceDoc:
    """A GitLab doc from ``{path, repo?, body?, title?}``."""
    path, repo = spec["path"], spec.get("repo", "r")
    return SourceDoc(path, repo, "c1", spec.get("body", "hello"), f"http://u/{path}", spec.get("title", "A"), (),
                     spec.get("blob", "b-" + spec.get("body", "hello")))


def key(path: str, repo: str = "r") -> str:
    return gitlab.s3_key_for(repo, path)


def held(path: str, repo: str = "r", version: str = "v2") -> dict:
    return {"key": key(path, repo), "version": version, "reason": "not UTF-8", "projectOrSpace": repo, "path": path}


A, B, C = {"path": "a.md"}, {"path": "b.md"}, {"path": "c.md"}
S1 = {"path": "x.md", "repo": "s"}
NEW, OLD = {"defaultBranch": "main", "sha": "new"}, {"defaultBranch": "main", "sha": "old"}
PLAN_CASES = [
    {"name": "first run writes everything", "prior": [], "docs": [A, B]},
    {"name": "unchanged writes nothing", "prior": [A, B], "docs": [A, B]},
    {"name": "cosmetic change is unchanged", "prior": [{"path": "a.md", "body": "hello"}], "docs": [{"path": "a.md", "body": "hello  \r\n"}]},
    {"name": "body change", "prior": [A], "docs": [{"path": "a.md", "body": "changed"}]},
    {"name": "title change rewrites metadata only", "prior": [A], "docs": [{"path": "a.md", "title": "New"}]},
    {"name": "removed key", "prior": [A, B, C], "docs": [A]},
    {"name": "seen but not fetched", "prior": [A, B], "docs": [A], "extraSeen": [key("b.md")]},
    {"name": "removal while another key is unread", "prior": [A, B, C], "docs": [], "extraSeen": [key("a.md")],
     "unread": [key("b.md")]},
    {"name": "pending keys stay", "prior": [A, B], "docs": [], "pending": [key("a.md"), key("b.md")]},
    {"name": "same path in two repos", "prior": [{"path": "README.md", "repo": "a"}, {"path": "README.md", "repo": "b"}],
     "docs": [{"path": "README.md", "repo": "a"}]},
    {"name": "held-back token unchanged: listed, not fetched, kept", "prior": [A, B], "docs": [B],
     "extraSeen": [key("a.md")], "excluded": [held("a.md")]},
    {"name": "held-back record listed as a ref is kept", "prior": [B], "docs": [B], "refsOnly": [key("a.md")],
     "excluded": [held("a.md")]},
    {"name": "held-back token changed: held back again, stored version withdrawn", "prior": [A, B], "docs": [B],
     "extraSeen": [key("a.md")], "excluded": [held("a.md", version="v3")], "superseded": [key("a.md")],
     "withdrawnShas": {key("a.md"): "new-sha"}},
    {"name": "withdrawn without a stored metadata file", "prior": [A], "docs": [], "extraSeen": [key("a.md")],
     "superseded": [key("a.md")], "withdrawnShas": {key("a.md"): None}},
    {"name": "new document held back is not withdrawn", "prior": [A], "docs": [A], "extraSeen": [key("new.md")],
     "excluded": [held("new.md")], "superseded": [key("new.md")]},
    {"name": "held-back record nobody lists is dropped", "prior": [A], "docs": [A], "excluded": [held("x.md", "s")]},
    {"name": "unreadable scope keeps its records", "prior": [A, S1], "docs": [A], "extraSeen": [key("x.md", "s")],
     "excluded": [held("y.md", "s")], "unreadableScopes": {"s": "HTTP 503"},
     "unreadable": {"s": "2026-11-30T03:00:00Z"}, "cursors": {"gitlab/r/": NEW, "gitlab/s/": OLD},
     "priorCursors": {"gitlab/s/": OLD}},
    {"name": "cursor: nothing held takes the new one", "prior": [], "docs": [A],
     "cursors": {"gitlab/r/": NEW, "gitlab/s/": NEW}},
    {"name": "cursor: unread keeps the prior one", "prior": [], "docs": [A], "unread": [key("b.md")],
     "cursors": {"gitlab/r/": NEW, "gitlab/s/": NEW}, "priorCursors": {"gitlab/r/": OLD}},
    {"name": "cursor: unread without a prior one has none", "prior": [], "docs": [A], "unread": [key("b.md")],
     "cursors": {"gitlab/r/": NEW}},
    {"name": "cursor: pending keeps the prior one", "prior": [], "docs": [A], "pending": [key("b.md", "s")],
     "cursors": {"gitlab/r/": NEW, "gitlab/s/": NEW}, "priorCursors": {"gitlab/s/": OLD}},
    {"name": "cursor: prefix is not a near match", "prior": [], "docs": [A], "unread": [key("b.md", "ss")],
     "cursors": {"gitlab/s/": NEW}, "priorCursors": {"gitlab/s/": OLD}},
    {"name": "cursor: absent new cursor drops it", "prior": [], "docs": [A], "priorCursors": {"gitlab/r/": OLD}},
]


def state_of(prior_docs: list[dict]) -> ImportCheckpoint:
    documents = [document_for(gdoc(d)) for d in prior_docs]
    changes = Changes(refs={d.key: d for d in documents}, seen_keys=frozenset(d.key for d in documents))
    plan = engine.plan_checkpoint(prior=ImportCheckpoint(), documents=documents, changes=changes, unread=(), pending=(),
                                  excluded={}, superseded=())
    return engine.finish_state(plan, ImportCheckpoint(), {}, {}, {}, {})


def plan_decision(case: dict) -> dict:
    prior = state_of(case["prior"])
    prior.cursors.update(case.get("priorCursors", {}))
    documents = [document_for(gdoc(d)) for d in case["docs"]]
    refs = {d.key: d for d in documents}
    refs.update({k: None for k in case.get("refsOnly", [])})
    excluded = {q["key"]: ExcludedDocument(q["key"], q["version"], q["reason"], q["projectOrSpace"], q["path"])
                for q in case.get("excluded", [])}
    changes = Changes(refs=refs, seen_keys=frozenset([d.key for d in documents] + case.get("extraSeen", [])),
                      unreadable_projects_or_spaces=case.get("unreadableScopes", {}))
    plan = engine.plan_checkpoint(prior=prior, documents=documents, changes=changes, unread=case.get("unread", ()),
                                  pending=case.get("pending", ()), excluded=excluded, superseded=case.get("superseded", ()))
    unreadable = {name: UnreadableProjectOrSpace(name, case["unreadableScopes"][name], sync)
                  for name, sync in case.get("unreadable", {}).items()}
    state = engine.finish_state(plan, prior, case.get("withdrawnShas", {}), unreadable, case.get("cursors", {}),
                                case.get("priorCursors", {}))
    withdrawn = case.get("withdrawnShas", {})
    return {
        "writeBody": sorted(d.document.key for d in plan.sync.docs if d.write_body),
        "writeMetadata": sorted(d.document.key for d in plan.sync.docs if d.write_metadata),
        "removed": sorted(e.key for e in plan.sync.removal_markers),
        "withdraw": list(plan.withdraw),
        "excludedKept": sorted(plan.excluded),
        "held": sorted(plan.held),
        "seen": sorted(plan.seen),
        "entries": sorted([e.key, e.version, e.label, e.metadata_sha == withdrawn[e.key] if withdrawn.get(e.key) else None]
                          for e in state.entries.values()),
        "unreadable": sorted(state.unreadable),
        "cursors": {k: dict(v) for k, v in sorted(state.cursors.items())},
    }


# --- Engine: sync state decoding ------------------------------------------------------------------

def _good() -> dict:
    return {
        "version": 1,
        "entries": {"gitlab/team/a/x.md": {"body_sha": "b1", "metadata_sha": "m1", "version": "v", "label": "x.md", "parent": ""}},
        "excluded": {"gitlab/team/a/bad.md": {"version": "v2", "reason": "not UTF-8", "projectOrSpace": "team/a", "path": "bad.md"}},
        "unreadable": {"team/b": {"reason": "HTTP 404", "lastGoodSync": "2026-11-17T03:00:00Z"}},
        "cursors": {"gitlab/team/a/": {"defaultBranch": "main", "sha": "s1"}},
    }


def _with(change) -> dict:
    state = _good()
    change(state)
    return state


DECODE_CASES = [
    {"name": "good", "source": "gitlab", "state": _good()},
    {"name": "minimal", "source": "gitlab", "state": {"version": 1}},
    {"name": "another version", "source": "gitlab", "state": _with(lambda s: s.update(version=2))},
    {"name": "version as text", "source": "gitlab", "state": _with(lambda s: s.update(version="1"))},
    {"name": "entries is a list", "source": "gitlab", "state": _with(lambda s: s.update(entries=[]))},
    {"name": "entries is null", "source": "gitlab", "state": _with(lambda s: s.update(entries=None))},
    {"name": "entry outside the prefix", "source": "gitlab",
     "state": _with(lambda s: s["entries"].update({"confluence/E/1.html": s["entries"]["gitlab/team/a/x.md"]}))},
    {"name": "empty metadata sha", "source": "gitlab",
     "state": _with(lambda s: s["entries"]["gitlab/team/a/x.md"].update(metadata_sha=""))},
    {"name": "missing label", "source": "gitlab", "state": _with(lambda s: s["entries"]["gitlab/team/a/x.md"].pop("label"))},
    {"name": "cursor key without slash", "source": "gitlab",
     "state": _with(lambda s: s.update(cursors={"gitlab/team/a": {"defaultBranch": "main", "sha": "s1"}}))},
    {"name": "cursor with unknown field", "source": "gitlab",
     "state": _with(lambda s: s["cursors"]["gitlab/team/a/"].update(x="1"))},
    {"name": "held-back key outside the prefix", "source": "gitlab",
     "state": _with(lambda s: s["excluded"].update({"other/x.md": s["excluded"]["gitlab/team/a/bad.md"]}))},
    {"name": "held-back record with a number", "source": "gitlab",
     "state": _with(lambda s: s["excluded"]["gitlab/team/a/bad.md"].update(version=2))},
    {"name": "old quarantined name", "source": "gitlab", "state": _with(lambda s: s.update(quarantined={}))},
    {"name": "unreadable record with a number", "source": "gitlab",
     "state": _with(lambda s: s["unreadable"].update({"team/b": {"reason": 1, "lastGoodSync": ""}}))},
    {"name": "confluence optional cursor field", "source": "confluence",
     "state": {"version": 1, "cursors": {"confluence/ENG/": {"spaceId": "9", "deprecated": ""}}}},
    {"name": "confluence empty space id", "source": "confluence",
     "state": {"version": 1, "cursors": {"confluence/ENG/": {"spaceId": ""}}}},
    {"name": "not an object", "source": "gitlab", "state": [1]},
]
ADAPTERS = {"gitlab": GitLabAdapter(None), "confluence": ConfluenceAdapter(None)}


def decode_decision(case: dict) -> dict:
    try:
        state = engine.decode_checkpoint(ADAPTERS[case["source"]], json.dumps(case["state"]).encode("utf-8"))
    except engine.StateCorruptError:
        return {"corrupt": True}
    return {"corrupt": False, "entries": sorted(state.entries), "excluded": sorted(state.excluded),
            "unreadable": sorted(state.unreadable), "cursors": {k: dict(v) for k, v in sorted(state.cursors.items())}}


def build() -> dict:
    return {
        "_comment": "Written by ingestion/oracle/gen_core_oracle.py from the Python ingestion. Decisions, not bytes (D2).",
        "metadata": [{**c, "expected": (lambda t: {"metadata": attributes(t), "budget": metadata.check_budget(t)})(
            metadata.serialize_metadata(c["attributes"]))} for c in METADATA_CASES],
        "fit": [{**c, "expected": (lambda t: {"kept": kept(t), "budget": metadata.check_budget(t)})(
            metadata.fit({**c["attributes"], "identifiers": c["list"]}, "identifiers"))} for c in FIT_CASES],
        "budget": [{**c, "expected": metadata.check_budget(c["text"])} for c in BUDGET_TEXTS],
        "deprecate": [{**c, "expected": attributes(metadata.mark_deprecated(c["text"]))} for c in DEPRECATE_TEXTS],
        "epoch": [{"raw": raw, "expected": metadata.parse_epoch(raw)} for raw in EPOCHS],
        "utcIso": [{"millis": ms, "expected": engine.utc_iso(_dt.datetime.fromtimestamp(ms / 1000, _dt.timezone.utc))}
                   for ms in UTC_MILLIS],
        "gitlab": [{**c, "expected": gitlab_decision(c)} for c in GITLAB_CASES],
        "confluence": [{**c, "expected": confluence_decision(c)} for c in CONFLUENCE_CASES],
        "plan": [{**c, "expected": plan_decision(c)} for c in PLAN_CASES],
        "decode": [{**c, "expected": decode_decision(c)} for c in DECODE_CASES],
    }


if __name__ == "__main__":
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(build(), indent=1, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")
    print(f"wrote {OUT}")
