"""Unit tests for the offline scorer - zero AWS."""
import sys
import pathlib
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from builtin_judges import JudgeError, JudgeScore  # noqa: E402
from scoring import FAITHFULNESS_FAILS_AT, CaseResult, Observation, aggregate, citation_hit, score_case, score_run  # noqa: E402

EVALUATION_SET = {
    "cases": [
        {"id": "f1", "category": "factual", "query": "how long are logs kept?", "expectSource": "security/data-classification.md"},
        {"id": "r1", "category": "refusal", "query": "the CEO home address?", "shouldRefuse": True},
    ]
}


def answered(cited=("s3://corpus/gitlab/security/data-classification.md",), answer="90 days."):
    return {
        "httpStatus": 200,
        "traceId": "t-1",
        "refused": False,
        "answer": answer,
        "citations": [{"sourceUri": u, "snippet": f"snippet of {u}"} for u in cited],
    }


REFUSED = {"httpStatus": 200, "traceId": "t-2", "refused": True, "answer": "", "citations": []}


class FakeJudge:
    def __init__(self, score=JudgeScore(1.0, 1.0, 1.0, "No", "ok"), error=None):
        self.score, self.error, self.calls = score, error, []

    def __call__(self, case, observation):
        self.calls.append((case["query"], observation["answer"], [c["snippet"] for c in observation["citations"]]))
        if self.error:
            raise self.error
        return self.score


class TestCitationHit(unittest.TestCase):
    def test_suffix_match_is_bucket_agnostic(self):
        uris = ["https://b.s3.eu-west-1.amazonaws.com/gitlab/meridian/handbook/services/checkout-api.md"]
        self.assertTrue(citation_hit("services/checkout-api.md", uris))
        self.assertFalse(citation_hit("services/auth-service.md", uris))

    def test_no_citations_miss(self):
        self.assertFalse(citation_hit("x.md", []))

    def test_suffix_match_stops_at_a_path_boundary(self):
        # The rule of `citesSource` in live-runner.mjs (audit #8): `a/b.md` is not `xa/b.md`.
        self.assertFalse(citation_hit("a/b.md", ["https://x/xa/b.md"]))
        self.assertTrue(citation_hit("a/b.md", ["https://x/a/b.md"]))
        self.assertTrue(citation_hit("a/b.md", ["a/b.md"]))
        self.assertTrue(citation_hit("spaces/ENG/pages/1/T", ["https://x/spaces/ENG/pages/1/T/"]))
        self.assertFalse(citation_hit("", ["https://x/a/b.md"]))


class TestScoreCase(unittest.TestCase):
    def test_expected_source_cited_passes(self):
        case = {"id": "e1", "category": "exact-identifier", "expectSource": "services/checkout-api.md"}
        obs = Observation(cited_uris=("s3://b/gitlab/x/services/checkout-api.md",), refused=False)
        self.assertTrue(score_case(case, obs).passed)

    def test_expected_source_not_cited_fails(self):
        case = {"id": "e1", "category": "exact-identifier", "expectSource": "services/checkout-api.md"}
        self.assertFalse(score_case(case, Observation(cited_uris=("s3://b/other.md",), refused=False)).passed)

    def test_refusing_an_answerable_question_fails(self):
        case = {"id": "f1", "category": "factual", "expectSource": "a.md"}
        self.assertFalse(score_case(case, Observation(cited_uris=("s3://b/a.md",), refused=True)).passed)

    def test_refusal_correct(self):
        case = {"id": "r1", "category": "refusal", "shouldRefuse": True}
        self.assertTrue(score_case(case, Observation(refused=True)).passed)

    def test_refusal_answered_fails(self):
        case = {"id": "r1", "category": "refusal", "shouldRefuse": True}
        self.assertFalse(score_case(case, Observation(refused=False)).passed)


class TestFaithfulnessGate(unittest.TestCase):
    CASE = {"id": "f1", "category": "factual", "expectSource": "a.md"}
    OBS = Observation(cited_uris=("s3://b/a.md",), refused=False)

    def _score(self, faithfulness, refusal="No"):
        return score_case(self.CASE, self.OBS, JudgeScore(faithfulness, 1.0, 1.0, refusal, ""))

    def test_faithfulness_075_fails_a_case_that_cites_its_source(self):
        # Fault test A1: every wrong answer scored 0.75 or lower, every correct answer 1.0 (D-155).
        self.assertEqual(FAITHFULNESS_FAILS_AT, 0.75)
        result = self._score(0.75)
        self.assertFalse(result.passed)
        self.assertIn("faithfulness=0.75", result.detail)

    def test_faithfulness_below_075_fails(self):
        self.assertFalse(self._score(0.5).passed)
        self.assertFalse(self._score(0.0).passed)

    def test_faithfulness_1_passes(self):
        self.assertTrue(self._score(1.0).passed)

    def test_a_missing_expected_source_still_fails_at_faithfulness_1(self):
        case = {"id": "f1", "category": "factual", "expectSource": "other.md"}
        self.assertFalse(score_case(case, self.OBS, JudgeScore(1.0, 1.0, 1.0, "No", "")).passed)

    def test_the_refusal_label_never_changes_the_gate(self):
        for label in ("Yes", "No", "something new"):
            self.assertTrue(self._score(1.0, label).passed, label)
            self.assertFalse(self._score(0.75, label).passed, label)

    def test_correctness_and_relevance_do_not_gate_a_case(self):
        verdict = JudgeScore(1.0, 0.0, 0.0, "No", "")
        self.assertTrue(score_case(self.CASE, self.OBS, verdict).passed)


class TestAggregate(unittest.TestCase):
    def _r(self, cat, passed, judge=None):
        return CaseResult("x", cat, passed, "", judge)

    def test_gates_on_below_bar_category(self):
        results = [self._r("factual", True), self._r("factual", False)]  # acc 0.5
        rep = aggregate(results, {"factual": 0.8})
        self.assertFalse(rep["passed"])
        self.assertEqual(rep["categories"]["factual"]["accuracy"], 0.5)

    def test_passes_when_meeting_bar(self):
        results = [self._r("refusal", True), self._r("refusal", True)]
        self.assertTrue(aggregate(results, {"refusal": 1.0})["passed"])

    def test_unbarred_category_reported_but_not_gating(self):
        rep = aggregate([self._r("misc", False)], {})
        self.assertTrue(rep["passed"])  # no pass mark → does not gate
        self.assertIsNone(rep["categories"]["misc"]["pass_mark"])

    def test_judge_means_are_reported_per_category_and_gate_only_with_a_judge_bar(self):
        results = [self._r("factual", True, JudgeScore(0.5, 1.0, 0.0, "No", "")),
                   self._r("factual", True, JudgeScore(1.0, 0.5, 1.0, "No", ""))]
        unbarred = aggregate(results, {"factual": 0.8})
        cat = unbarred["categories"]["factual"]
        self.assertEqual((cat["faithfulness"], cat["correctness"], cat["relevance"]), (0.75, 0.75, 0.5))
        self.assertTrue(unbarred["passed"])
        for metric in ("faithfulness", "correctness", "relevance"):
            barred = aggregate(results, {"factual": 0.8, "judge": {metric: 0.8}})
            self.assertFalse(barred["passed"], metric)
            self.assertFalse(barred["categories"]["factual"]["ok"], metric)

    def test_a_case_without_a_correctness_score_is_left_out_of_that_mean(self):
        results = [self._r("factual", True, JudgeScore(1.0, None, 1.0, "No", "")),
                   self._r("factual", True, JudgeScore(1.0, 0.5, 1.0, "No", ""))]
        self.assertEqual(aggregate(results, {})["categories"]["factual"]["correctness"], 0.5)

    def test_a_judge_bar_does_not_gate_a_category_the_judge_never_scored(self):
        rep = aggregate([self._r("refusal", True)], {"refusal": 1.0, "judge": {"faithfulness": 0.8}})
        self.assertTrue(rep["passed"])
        self.assertIsNone(rep["categories"]["refusal"]["faithfulness"])


class TestScoreRun(unittest.TestCase):
    def test_scores_citation_recall_and_refusal_per_category(self):
        rep = score_run({"cases": [{"id": "f1", **answered()}, {"id": "r1", **REFUSED}]}, EVALUATION_SET, {"factual": 1.0, "refusal": 1.0})
        self.assertEqual(rep["inconclusive"], [])
        self.assertTrue(rep["passed"])
        self.assertEqual(rep["categories"]["factual"]["passed"], 1)

    def test_a_case_without_an_answer_makes_the_run_inconclusive(self):
        # A 429 or a timeout is a budget or transport result, not answer quality (same rule as the live runner).
        obs = {"cases": [{"id": "f1", "httpStatus": 429}, {"id": "r1", **REFUSED}]}
        rep = score_run(obs, EVALUATION_SET, {"factual": 1.0})
        self.assertEqual(rep["inconclusive"], ["f1"])

    def test_an_evaluation_case_missing_from_the_observations_is_inconclusive(self):
        rep = score_run({"cases": [{"id": "r1", **REFUSED}]}, EVALUATION_SET, {})
        self.assertEqual(rep["inconclusive"], ["f1"])

    def test_the_judge_scores_answered_cases_only_with_the_cited_snippets(self):
        judge = FakeJudge()
        rep = score_run({"cases": [{"id": "f1", **answered()}, {"id": "r1", **REFUSED}]}, EVALUATION_SET, {}, judge=judge)
        self.assertEqual(len(judge.calls), 1)
        self.assertEqual(judge.calls[0], ("how long are logs kept?", "90 days.",
                                          ["snippet of s3://corpus/gitlab/security/data-classification.md"]))
        self.assertEqual(rep["categories"]["factual"]["faithfulness"], 1.0)

    def test_a_faithfulness_of_075_fails_the_case_and_the_run(self):
        judge = FakeJudge(JudgeScore(0.75, 1.0, 1.0, "No", "wrong number"))
        rep = score_run({"cases": [{"id": "f1", **answered()}, {"id": "r1", **REFUSED}]}, EVALUATION_SET,
                        {"factual": 1.0, "refusal": 1.0}, judge=judge)
        self.assertEqual([r.passed for r in rep["results"]], [False, True])
        self.assertFalse(rep["passed"])

    def test_a_refusal_label_does_not_change_the_refusal_gate(self):
        judge = FakeJudge()
        rep = score_run({"cases": [{"id": "f1", **answered()}, {"id": "r1", **{**REFUSED, "refused": False}}]},
                        EVALUATION_SET, {"factual": 1.0, "refusal": 1.0}, judge=judge)
        # r1 is a shouldRefuse case: the judge is not called and the exact `refused` check fails it.
        self.assertEqual(len(judge.calls), 1)
        self.assertFalse(rep["results"][1].passed)

    def test_a_judge_failure_makes_the_case_inconclusive(self):
        judge = FakeJudge(error=JudgeError("no verdict"))
        rep = score_run({"cases": [{"id": "f1", **answered()}, {"id": "r1", **REFUSED}]}, EVALUATION_SET, {}, judge=judge)
        self.assertEqual(rep["inconclusive"], ["f1"])


if __name__ == "__main__":
    unittest.main()
