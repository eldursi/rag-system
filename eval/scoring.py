"""Offline scorer for /query evaluation runs (D-83) - pure, no AWS, fully unit-testable.

It scores the observations file the live runner (`run_live_eval.mjs`) writes: one entry per evaluation
case with the /query response (refused flag, answer, citations, traceId) and the audit record read
by traceId. Evaluation runs only through /query, so it measures what users get.

  - Citation recall: an answerable case passes when the answer cites its expected source.
  - Refusal correctness: a `shouldRefuse` case passes when /query refused it.
  - AgentCore judges (optional, `builtin_judges.py`, D-155): per answered case, a Faithfulness score of
    0.75 or lower fails the case. Correctness and relevance are reported per category as means and gate
    only where `pass_marks.json` carries a `judge` pass mark (owner input). The Refusal label is information only.

A case without an answer (HTTP error, timeout, missing from the file, or no judge verdict) is
INCONCLUSIVE, never a failure: an outage or an exhausted daily cap is not answer quality.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable, Sequence

from builtin_judges import Judge, JudgeError, JudgeScore

# In the fault test every wrong answer scored 0.75 or lower and every correct answer 1.0.
FAITHFULNESS_FAILS_AT = 0.75


@dataclass(frozen=True)
class CaseResult:
    case_id: str
    category: str
    passed: bool
    detail: str
    judge: JudgeScore | None = None


@dataclass(frozen=True)
class Observation:
    """What /query returned for one case."""

    cited_uris: tuple[str, ...] = ()
    refused: bool | None = None


def citation_hit(expect_source: str, cited_uris: Sequence[str]) -> bool:
    """True if the expected source doc (a path suffix like 'services/checkout-api.md') is cited.
    Suffix match so the evaluation set is bucket/prefix-agnostic. The match stops at a path boundary
    (``a/b.md`` is not ``xa/b.md``) and ignores 1 trailing slash: the rule of ``citesSource`` in
    ``live-runner.mjs``."""
    if not expect_source:
        return False
    for uri in cited_uris:
        u = uri[:-1] if uri.endswith("/") else uri
        if u == expect_source or u.endswith("/" + expect_source):
            return True
    return False


def score_case(case: dict, obs: Observation, judge: JudgeScore | None = None) -> CaseResult:
    cid, cat = case["id"], case["category"]
    if case.get("shouldRefuse"):
        return CaseResult(cid, cat, obs.refused is True, f"refused={obs.refused} (want True)")
    if obs.refused:
        return CaseResult(cid, cat, False, "refused an answerable question", judge)
    expect = case["expectSource"]
    hit = citation_hit(expect, obs.cited_uris)
    detail = f"expected {expect} {'cited' if hit else 'NOT cited'}"
    if judge is not None and judge.faithfulness <= FAITHFULNESS_FAILS_AT:
        hit = False
        detail += f"; faithfulness={judge.faithfulness} (fails at {FAITHFULNESS_FAILS_AT} or lower)"
    return CaseResult(cid, cat, hit, detail, judge)


def _mean(values: list[float]) -> float | None:
    return round(sum(values) / len(values), 3) if values else None


def aggregate(results: list[CaseResult], pass_marks: dict) -> dict:
    """Per-category accuracy (and judge means) against pass marks. A category with no pass mark is reported
    but does not gate (explicit: don't silently pass a category with no pass mark)."""
    judge_marks = pass_marks.get("judge") or {}
    by_cat: dict[str, list[CaseResult]] = {}
    for r in results:
        by_cat.setdefault(r.category, []).append(r)
    categories: dict[str, dict] = {}
    gating_passed = True
    for cat, rs in sorted(by_cat.items()):
        passed = sum(1 for r in rs if r.passed)
        acc = passed / len(rs)
        mark = pass_marks.get(cat)
        mark = mark if isinstance(mark, (int, float)) else None
        cat_ok = mark is None or acc >= mark
        means = {
            metric: _mean([getattr(r.judge, metric) for r in rs if r.judge is not None and getattr(r.judge, metric) is not None])
            for metric in ("faithfulness", "correctness", "relevance")
        }
        for metric, mean in means.items():
            if mean is not None and metric in judge_marks and mean < judge_marks[metric]:
                cat_ok = False
        if not cat_ok:
            gating_passed = False
        categories[cat] = {
            "passed": passed, "total": len(rs), "accuracy": round(acc, 3), "pass_mark": mark, "ok": cat_ok, **means,
        }
    return {"categories": categories, "passed": gating_passed}


def score_run(observations: dict, evaluation_set: dict, pass_marks: dict, judge: Judge | None = None) -> dict:
    """Score a live run's observations file against the evaluation set and pass marks."""
    by_id = {o["id"]: o for o in observations.get("cases", [])}
    results: list[CaseResult] = []
    inconclusive: list[str] = []
    for case in evaluation_set["cases"]:
        o = by_id.get(case["id"])
        if o is None or o.get("httpStatus") != 200:
            inconclusive.append(case["id"])
            continue
        citations = o.get("citations") or []
        obs = Observation(
            cited_uris=tuple(c.get("sourceUri", "") for c in citations if c.get("sourceUri")),
            refused=o.get("refused"),
        )
        verdict = None
        if judge is not None and not case.get("shouldRefuse") and obs.refused is False:
            try:
                verdict = judge(case, o)
            except JudgeError:
                inconclusive.append(case["id"])
                continue
        results.append(score_case(case, obs, verdict))
    report = aggregate(results, pass_marks)
    report["results"] = results
    report["inconclusive"] = inconclusive
    return report
