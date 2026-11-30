"""Draft evaluation set candidates for the owner to review (D-172, ticket 79). Offline: not on the answer path.

  DRAFT_MODEL_ARN=<eu. inference profile ARN> python3 eval/draft_evaluation_set.py [--corpus sample-corpus]
      [--out .scratch/architecture-review-2026-11/evaluation-set-candidates.md] [--pages N] [--pairs 5]
      [--seed 0] [--region eu-west-1]

1. Read the `*.md` pages and the `*.html` pages (Confluence, stored as rendered HTML, D-126) of a local corpus
   folder, such as a copy of the Corpus bucket. An HTML page gives its text, not its markup. The source path comes
   from the metadata `url` when there is one (`spaces/...` for Confluence, the file path for GitLab), like `expectSource`. Skip the metadata files (`*.metadata.json`), the corpus root
   `README.md` (in `sample-corpus/` it describes the test corpus, not employee knowledge) and deprecated
   pages (the deprecated filter hides them from retrieval, so a case citing one can only fail).
2. Per page, 1 Converse call drafts a factual candidate, plus an exact-identifier candidate when the page
   declares an identifier. Per random page pair (`--pairs`), 1 call drafts a comparison or multi-part
   candidate that needs both pages.
3. Per candidate, a second call critiques it: answerable from the cited page(s), 1 clear answer, not
   trivial. A candidate whose `expectAnswerContains` is not on its page is dropped without that call.
4. Write every candidate, keeps first and drops last, to a separate file marked `draft, not approved`.

The model is configuration (rule 2): env `DRAFT_MODEL_ARN`, an `eu.` inference profile only (rule 1).
A reply that is not JSON is skipped and counted, never retried. The run prints the Converse token usage.
Drafts are seeds: the owner approves each case before it enters `eval/evaluation_set.json` (eval/AGENTS.md).
"""
from __future__ import annotations

import argparse
import datetime
import itertools
import json
import os
import pathlib
import random
import re
import sys
from dataclasses import dataclass, replace
from html.parser import HTMLParser
from typing import Any

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
DEFAULT_CORPUS = ROOT / "sample-corpus"
DEFAULT_OUT = ROOT / ".scratch" / "architecture-review-2026-11" / "evaluation-set-candidates.md"
# The reviewed draft and the evaluation set are owner-approved files: a model never writes them.
PROTECTED_NAMES = ("golden-set-draft.md", "evaluation_set.json")
MODEL_ENV = "DRAFT_MODEL_ARN"
# The same <geo>.<provider>.<model> shape as `assertEuModelArn` (infra/config.ts), but stricter: only `eu.`.
EU_PROFILE = re.compile(r"^(?:arn:aws:bedrock:[a-z0-9-]+:\d{12}:inference-profile/)?eu\.[a-z0-9-]+\.[^/\s]+$")
FENCE = re.compile(r"^```(?:json)?\s*\n(.*)\n```$", re.DOTALL)
PAGE_KINDS = ("factual", "exact-identifier")
PAIR_KINDS = ("comparison", "multi-part")
CATEGORY = {"factual": "factual", "exact-identifier": "exact-identifier", "comparison": "multi-hop",
            "multi-part": "multi-hop"}
ID_PREFIX = {"factual": "cf", "exact-identifier": "ce", "multi-hop": "cm"}

DRAFT_SYSTEM = """You write test cases for an internal documentation assistant. Employees ask it questions \
in their own words, and it answers from company pages and cites them.

Rules:
- Write each question the way a busy employee types it into a chat box: short, plain, lower case is fine. \
Ask about a task or a problem they have ("can I deploy on friday afternoon?"), never about "the document" or \
"the page".
- Never copy a sentence or a long phrase from the page into the question. Use everyday words. Keep only the \
names an employee already knows: services, teams, error codes, flags, routes.
- Each question has 1 clear answer that the page states. No yes/no questions, no question whose answer is \
the page title, no question that needs knowledge outside the page.
- expectAnswerContains is the short answer: 1 to 6 words copied exactly from the page (for example a number \
with its unit, a team name, a time) that every correct answer must contain.
- rationale is 1 line: what the case tests.
- Reply with JSON only: no prose, no Markdown."""

CRITIC_SYSTEM = """You review draft test cases for an internal documentation assistant. Be strict: a weak case \
wastes the owner's review time. Reply with JSON only: no prose, no Markdown."""


@dataclass(frozen=True)
class Page:
    path: str  # relative to the corpus root, like `expectSource` in eval/evaluation_set.json
    text: str
    identifiers: tuple[str, ...]  # "value (kind)"


@dataclass(frozen=True)
class Candidate:
    kind: str
    category: str
    query: str
    sources: tuple[str, ...]
    answer: str  # expectAnswerContains
    rationale: str
    verdict: str = ""
    reason: str = ""


def check_model_arn(value: str | None) -> str:
    arn = (value or "").strip()
    if not EU_PROFILE.match(arn):
        raise ValueError(f"{MODEL_ENV} must be an eu. inference profile ARN or id (got {value!r})")
    return arn


def check_out_path(path: pathlib.Path) -> pathlib.Path:
    if path.name in PROTECTED_NAMES:
        raise ValueError(f"refusing to write {path}: drafts go to a separate file, the owner approves each case")
    return path


def _front_matter(text: str) -> dict[str, str]:
    if not text.startswith("---\n"):
        return {}
    end = text.find("\n---", 4)
    lines = text[4:end].splitlines() if end > 0 else []
    return {k.strip(): v.strip() for k, _, v in (line.partition(":") for line in lines) if v}


class _Text(HTMLParser):
    """The text a reader sees on a rendered HTML page: no tags, no script or style bodies."""

    SKIP = ("script", "style")

    def __init__(self):
        super().__init__()
        self.parts: list[str] = []
        self.skipping = 0

    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP:
            self.skipping += 1
        self.parts.append(" ")

    def handle_endtag(self, tag):
        if tag in self.SKIP and self.skipping:
            self.skipping -= 1
        self.parts.append(" ")

    def handle_data(self, data):
        if not self.skipping:
            self.parts.append(data)


def html_text(html: str) -> str:
    parser = _Text()
    parser.feed(html)
    parser.close()
    text = " ".join("".join(parser.parts).split())
    return re.sub(r" ([.,;:!?)])", r"\1", text)


def _source_path(url: str, rel: str) -> str:
    """The `expectSource` of a page: a citation is its metadata `url` (D-163), so the path is taken from it. A
    Confluence page: the URL from `spaces/` on. A GitLab page: the file path after `/-/blob/<branch>/`. Else `rel`."""
    if "/spaces/" in url:
        return url[url.index("spaces/"):]
    if "/-/blob/" in url:
        return url.split("/-/blob/", 1)[1].partition("/")[2] or rel
    return rel


def load_pages(corpus: pathlib.Path) -> list[Page]:
    pages = []
    for file in sorted([*corpus.rglob("*.md"), *corpus.rglob("*.html")]):
        rel = file.relative_to(corpus).as_posix()
        if rel == "README.md":
            continue
        text = file.read_text(encoding="utf-8")
        front = _front_matter(text)
        metadata_file = file.with_name(file.name + ".metadata.json")
        attrs = json.loads(metadata_file.read_text())["metadataAttributes"] if metadata_file.exists() else {}
        if file.suffix == ".html":
            text = html_text(text)
        rel = _source_path(attrs.get("url", {}).get("value", {}).get("stringValue", ""), rel)
        if front.get("status") == "deprecated" or attrs.get("deprecated", {}).get("value", {}).get("booleanValue"):
            continue
        # The metadata file (`kind#value`, D-166) is what a synced corpus has; the front matter (`kind:value`) is the fallback.
        raw = attrs.get("identifiers", {}).get("value", {}).get("stringListValue")
        pairs = [i.partition("#") for i in raw] if raw else [
            i.strip().partition(":") for i in front.get("identifiers", "").split(",") if i.strip()]
        pages.append(Page(rel, text, tuple(f"{value} ({kind})" for kind, _, value in pairs)))
    return pages


def sample(pages: list[Page], *, pages_cap: int | None, pairs: int, rng: random.Random):
    chosen = sorted(rng.sample(pages, pages_cap), key=lambda p: p.path) if pages_cap and pages_cap < len(pages) else pages
    combos = list(itertools.combinations(chosen, 2))
    return chosen, rng.sample(combos, min(pairs, len(combos)))


def _page_block(page: Page) -> str:
    return f'<page path="{page.path}">\n{page.text.strip()}\n</page>'


def page_prompt(page: Page) -> str:
    asks = ['- "factual": 1 concrete fact on this page (a number, a time limit, an owner, a rule) that an '
            "employee would need while working."]
    if page.identifiers:
        asks.append('- "exact-identifier": a question that contains 1 of the identifiers above exactly as written, '
                    "the way someone asks after seeing it in an alert, a log, a ticket or a config file.")
    identifiers = ", ".join(page.identifiers) or "none"
    return (f"{_page_block(page)}\n\nIdentifiers this page declares: {identifiers}\n\n"
            f"Write {len(asks)} candidate(s), 1 of each kind:\n" + "\n".join(asks) + "\n\n"
            'Reply with exactly this JSON shape:\n{"candidates": [{"kind": "factual", "query": "...", '
            '"expectAnswerContains": "...", "rationale": "..."}]}')


def pair_prompt(a: Page, b: Page) -> str:
    return (f"{_page_block(a)}\n\n{_page_block(b)}\n\n"
            "Write 1 question that an employee can answer only by reading BOTH pages. Pick the kind that fits:\n"
            '- "comparison": the same aspect of 2 things, for example who owns each or how each handles a failure.\n'
            '- "multi-part": 2 or 3 related asks, at least 1 answered only by the first page and at least 1 only '
            "by the second; or a 2-step question where 1 page gives the link (a dependency, a team, an error code) "
            "and the other gives the answer.\n"
            "If the pages share nothing an employee would connect, write the most natural question you can and say "
            "so in the rationale. Take expectAnswerContains from the page that holds the final answer.\n\n"
            'Reply with exactly this JSON shape:\n{"kind": "comparison", "query": "...", '
            '"expectAnswerContains": "...", "rationale": "..."}')


def critique_prompt(c: Candidate, pages: list[Page]) -> str:
    both = " The question needs every page above, not only 1." if len(pages) > 1 else ""
    return ("\n\n".join(_page_block(p) for p in pages) + "\n\n"
            f"Draft case:\ncategory: {c.category}\nquestion: {c.query}\nexpected answer contains: {c.answer}\n\n"
            "Check all 3:\n"
            "1. answerable: the page(s) above state the answer; no outside knowledge is needed.\n"
            "2. 1 clear answer: 2 careful readers of the page(s) give the same answer; the question is not vague.\n"
            "3. not trivial: the question does not copy the page's wording or a heading, its answer is not the "
            f"page title, and a real employee could plausibly ask it.{both}\n\n"
            'Reply with exactly this JSON shape:\n{"verdict": "keep" or "drop", "reason": "1 line; for a drop, '
            'name the failed check"}')


def parse_reply(text: str) -> Any:
    """The JSON object in a reply, bare or in 1 ``` fence; None for anything else."""
    body = text.strip()
    fenced = FENCE.match(body)
    try:
        value = json.loads(fenced.group(1) if fenced else body)
    except json.JSONDecodeError:
        return None
    return value if isinstance(value, dict) else None


class Converse:
    """1 Bedrock Converse call per `ask`, with the token usage summed over the run."""

    def __init__(self, client: Any, model: str):
        self.client, self.model = client, model
        self.input_tokens = self.output_tokens = 0

    def ask(self, system: str, prompt: str, *, max_tokens: int, temperature: float) -> str:
        response = self.client.converse(
            modelId=self.model, system=[{"text": system}],
            messages=[{"role": "user", "content": [{"text": prompt}]}],
            inferenceConfig={"maxTokens": max_tokens, "temperature": temperature})
        usage = response.get("usage") or {}
        self.input_tokens += usage.get("inputTokens", 0)
        self.output_tokens += usage.get("outputTokens", 0)
        return "".join(block.get("text", "") for block in response["output"]["message"]["content"])


def _candidate(item: Any, kinds: tuple[str, ...], sources: tuple[str, ...]) -> Candidate | None:
    if not isinstance(item, dict) or item.get("kind") not in kinds:
        return None
    fields = [item.get(k) for k in ("query", "expectAnswerContains", "rationale")]
    if not all(isinstance(f, str) and f.strip() for f in fields):
        return None
    query, answer, rationale = (f.strip() for f in fields)
    return Candidate(item["kind"], CATEGORY[item["kind"]], query, sources, answer, rationale)


def draft(pages: list[Page], pairs: list[tuple[Page, Page]], llm: Converse) -> tuple[list[Candidate], int]:
    """Candidates in draft order, and the count of skipped (unparseable) replies or items."""
    out, skipped = [], 0
    for page in pages:
        reply = parse_reply(llm.ask(DRAFT_SYSTEM, page_prompt(page), max_tokens=800, temperature=0.7))
        items = reply.get("candidates") if reply else None
        if not isinstance(items, list):
            skipped += 1
            continue
        kinds = PAGE_KINDS if page.identifiers else PAGE_KINDS[:1]
        seen = set()
        for item in items:
            c = _candidate(item, kinds, (page.path,))
            if c is None:
                skipped += 1
            elif c.kind not in seen:  # 1 per kind: a surplus candidate is ignored
                seen.add(c.kind)
                out.append(c)
    for a, b in pairs:
        c = _candidate(parse_reply(llm.ask(DRAFT_SYSTEM, pair_prompt(a, b), max_tokens=600, temperature=0.7)),
                       PAIR_KINDS, (a.path, b.path))
        if c is None:
            skipped += 1
        else:
            out.append(c)
    return out, skipped


def _on_page(answer: str, pages: list[Page]) -> bool:
    squash = lambda s: " ".join(s.lower().split())  # noqa: E731 - a line break on the page is not a difference
    return any(squash(answer) in squash(p.text) for p in pages)


def critique(candidates: list[Candidate], by_path: dict[str, Page], llm: Converse) -> tuple[list[Candidate], int]:
    out, skipped = [], 0
    for c in candidates:
        pages = [by_path[s] for s in c.sources]
        if not _on_page(c.answer, pages):
            out.append(replace(c, verdict="drop", reason="answer text not found in the cited page"))
            continue
        reply = parse_reply(llm.ask(CRITIC_SYSTEM, critique_prompt(c, pages), max_tokens=200, temperature=0.0))
        verdict, reason = (reply or {}).get("verdict"), (reply or {}).get("reason")
        if verdict not in ("keep", "drop") or not isinstance(reason, str):
            skipped += 1
            verdict, reason = "drop", "no critique: the reply was not JSON"
        out.append(replace(c, verdict=verdict, reason=reason.strip()))
    return out, skipped


def _cell(text: str) -> str:
    return " ".join(text.split()).replace("|", "\\|")


def render(candidates: list[Candidate], *, corpus: str, model: str, seed: int, pages: int, pairs: int,
           today: str) -> str:
    lines = [
        "# Evaluation set candidates (model drafts for owner review)", "", "Status: draft, not approved", "",
        # The profile id only: the ARN would put the account id in the file.
        f"Made by `eval/draft_evaluation_set.py` on {today} from `{corpus}`: {pages} pages, {pairs} page pairs, "
        f"seed {seed}, model profile `{model.rsplit('/', 1)[-1]}`.",
        "Drafts are seeds, not cases. The owner approves, edits or removes each one before it enters "
        "`eval/evaluation_set.json`. Synthetic cases never replace harvested real questions (`eval/AGENTS.md`).",
        "Pair cases list both pages in `expectSource`; `evaluation_set.json` has 1 `expectSource` per case today "
        "(`golden-set-draft.md`, open question 2). `verdict` and `critique` come from a second model call.", "",
        "| id | category | query | expectSource | expectAnswerContains | rationale | verdict | critique |",
        "|---|---|---|---|---|---|---|---|",
    ]
    counters: dict[str, int] = {}
    for c in sorted(candidates, key=lambda c: c.verdict != "keep"):  # stable: keeps first, drops last
        counters[c.category] = counters.get(c.category, 0) + 1
        cid = f"{ID_PREFIX[c.category]}{counters[c.category]}" + (f" ({c.kind})" if c.category == "multi-hop" else "")
        cells = [cid, c.category, c.query, "; ".join(c.sources), c.answer, c.rationale, c.verdict, c.reason]
        lines.append("| " + " | ".join(_cell(x) for x in cells) + " |")
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None, client: Any = None) -> int:
    ap = argparse.ArgumentParser(description="Draft evaluation set candidates for owner review (D-172).")
    ap.add_argument("--corpus", default=DEFAULT_CORPUS, type=pathlib.Path)
    ap.add_argument("--out", default=DEFAULT_OUT, type=pathlib.Path)
    ap.add_argument("--pages", type=int, help="cap the pages sampled (a real corpus)")
    ap.add_argument("--pairs", type=int, default=5, help="random page pairs, 1 two-page candidate each")
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--region", default="eu-west-1")
    args = ap.parse_args(argv)
    try:
        model = check_model_arn(os.environ.get(MODEL_ENV))
        out = check_out_path(args.out)
    except ValueError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2

    pages, pairs = sample(load_pages(args.corpus), pages_cap=args.pages, pairs=args.pairs,
                          rng=random.Random(args.seed))
    if client is None:
        import boto3  # here, so the tests and the offline scorer need no AWS SDK
        from botocore.config import Config

        # SDK retries cover throttling only; a reply that is not JSON is never retried.
        client = boto3.client("bedrock-runtime", region_name=args.region,
                              config=Config(retries={"max_attempts": 5, "mode": "adaptive"}))
    llm = Converse(client, model)
    drafted, skipped_drafts = draft(pages, pairs, llm)
    reviewed, skipped_critiques = critique(drafted, {p.path: p for p in pages}, llm)

    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(render(reviewed, corpus=args.corpus.name, model=model, seed=args.seed, pages=len(pages),
                          pairs=len(pairs), today=datetime.date.today().isoformat()))
    keeps = sum(c.verdict == "keep" for c in reviewed)
    print(f"wrote {out}: {len(reviewed)} candidates ({keeps} keep, {len(reviewed) - keeps} drop) "
          f"from {len(pages)} pages and {len(pairs)} pairs")
    print(f"unparseable replies: {skipped_drafts + skipped_critiques} (skipped, no retry)")
    print(f"input tokens: {llm.input_tokens}, output tokens: {llm.output_tokens}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
