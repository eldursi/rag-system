"""Pure scoring logic for the eval harness (ticket #15 scaffold) - no AWS, fully unit-testable.

The harness scores two things DETERMINISTICALLY today (runnable without an LLM judge):
  - retrieval accuracy: did the expected source document appear in the top-k retrieved results?
  - refusal correctness: did an unanswerable/out-of-corpus query refuse (R1) rather than answer?

Answer-quality (faithfulness/correctness) needs an LLM-as-judge and is the next layer (ADR-0002):
the case schema already carries `expectAnswerContains` hooks for it, but judging is out of scope
for this deterministic scaffold. Per-category accuracy is compared against configurable bars; the
runner exits non-zero when a category is below its bar. The starter bars are not a CI/promotion
gate until P8b supplies a harvested real-query set, calibration and an approved gate record.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class CaseResult:
    case_id: str
    category: str
    passed: bool
    detail: str


def retrieval_hit(expect_source: str, retrieved_uris: list[str]) -> bool:
    """True if the expected source doc (a path suffix like 'services/checkout-api.md') appears in
    any retrieved result URI. Suffix match so the golden set is bucket/prefix-agnostic."""
    return any(uri.rstrip("/").endswith(expect_source) for uri in retrieved_uris)


@dataclass(frozen=True)
class Observation:
    """What the runner observed for one case (from live AWS or a fake)."""

    retrieved_uris: tuple[str, ...] = ()
    refused: bool | None = None  # None = the full /query path wasn't exercised for this case


def score_case(case: dict, obs: Observation) -> CaseResult:
    cid, cat = case["id"], case["category"]
    if case.get("shouldRefuse"):
        if obs.refused is None:
            return CaseResult(cid, cat, False, "refusal case not exercised (no /query result)")
        return CaseResult(cid, cat, obs.refused is True, f"refused={obs.refused} (want True)")
    # retrieval case
    expect = case["expectSource"]
    hit = retrieval_hit(expect, list(obs.retrieved_uris))
    return CaseResult(cid, cat, hit, f"expected {expect} {'found' if hit else 'MISSING'} in top-k")


def aggregate(results: list[CaseResult], bars: dict[str, float]) -> dict:
    """Per-category accuracy + overall pass/fail against bars. A category with no bar must still be
    reported but does not gate (explicit: don't silently pass an unbarred category)."""
    by_cat: dict[str, list[CaseResult]] = {}
    for r in results:
        by_cat.setdefault(r.category, []).append(r)
    categories: dict[str, dict] = {}
    gating_passed = True
    for cat, rs in sorted(by_cat.items()):
        passed = sum(1 for r in rs if r.passed)
        acc = passed / len(rs)
        bar = bars.get(cat)
        cat_ok = bar is None or acc >= bar
        if bar is not None and not cat_ok:
            gating_passed = False
        categories[cat] = {"passed": passed, "total": len(rs), "accuracy": round(acc, 3), "bar": bar, "ok": cat_ok}
    return {"categories": categories, "passed": gating_passed}
