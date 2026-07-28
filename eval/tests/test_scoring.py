"""Unit tests for the eval scoring logic - zero AWS."""
import sys
import pathlib
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from scoring import Observation, aggregate, retrieval_hit, score_case  # noqa: E402


class TestRetrievalHit(unittest.TestCase):
    def test_suffix_match_is_bucket_agnostic(self):
        uris = ["https://b.s3.eu-west-1.amazonaws.com/gitlab/meridian/handbook/services/checkout-api.md"]
        self.assertTrue(retrieval_hit("services/checkout-api.md", uris))
        self.assertFalse(retrieval_hit("services/auth-service.md", uris))

    def test_empty_results_miss(self):
        self.assertFalse(retrieval_hit("x.md", []))


class TestScoreCase(unittest.TestCase):
    def test_retrieval_hit_passes(self):
        case = {"id": "e1", "category": "exact-identifier", "expectSource": "services/checkout-api.md"}
        obs = Observation(retrieved_uris=("s3://b/gitlab/x/services/checkout-api.md",))
        self.assertTrue(score_case(case, obs).passed)

    def test_retrieval_miss_fails(self):
        case = {"id": "e1", "category": "exact-identifier", "expectSource": "services/checkout-api.md"}
        self.assertFalse(score_case(case, Observation(retrieved_uris=("s3://b/other.md",))).passed)

    def test_refusal_correct(self):
        case = {"id": "r1", "category": "refusal", "shouldRefuse": True}
        self.assertTrue(score_case(case, Observation(refused=True)).passed)

    def test_refusal_answered_fails(self):
        case = {"id": "r1", "category": "refusal", "shouldRefuse": True}
        self.assertFalse(score_case(case, Observation(refused=False)).passed)

    def test_refusal_not_exercised_fails(self):
        # No /query result → cannot claim a pass (keeps CI honest, not silently green).
        case = {"id": "r1", "category": "refusal", "shouldRefuse": True}
        self.assertFalse(score_case(case, Observation(refused=None)).passed)


class TestAggregate(unittest.TestCase):
    def _r(self, cat, passed):
        from scoring import CaseResult

        return CaseResult("x", cat, passed, "")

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
        self.assertTrue(rep["passed"])  # no bar → does not gate
        self.assertFalse(rep["categories"]["misc"]["ok"] is True and rep["categories"]["misc"]["bar"] is not None)


if __name__ == "__main__":
    unittest.main()
