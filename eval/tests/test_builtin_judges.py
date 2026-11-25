"""D-155 (ticket 73): the AgentCore built-in judges replace our own LLM judge. Fake client, zero AWS.

`Evaluate` takes 1 evaluator per call and the evaluator id, never an ARN
(https://docs.aws.amazon.com/bedrock-agentcore/latest/APIReference/API_Evaluate.html, read 2026-11-25).
Correctness reads the expected answer from `evaluationReferenceInputs`
(https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/ground-truth-evaluations.html, read 2026-11-25).
"""
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from builtin_judges import JudgeError, JudgeScore, agentcore_judge  # noqa: E402

CASE = {"id": "f1", "category": "factual", "query": "how long are application logs retained?",
        "expectSource": "security/data-classification.md", "expectAnswerContains": "90 days"}
OBS = {"id": "f1", "httpStatus": 200, "refused": False, "answer": "Application logs are retained for 90 days.",
       "citations": [{"sourceUri": "s3://corpus/security/data-classification.md", "snippet": "Application logs: 90 days."}]}

DEFAULT = {
    "Builtin.Faithfulness": (1.0, "Completely Yes"),
    "Builtin.Correctness": (1.0, "Correct"),
    "Builtin.ResponseRelevance": (0.5, "Partially"),
    "Builtin.Refusal": (0.0, "No"),
}


class FakeClient:
    def __init__(self, scores=None, error=None, errors=None):
        self.scores = {**DEFAULT, **(scores or {})}
        self.error = error
        self.errors = errors or {}  # evaluatorId -> evaluationResults entry without a value
        self.calls = []

    def evaluate(self, **kwargs):
        self.calls.append(kwargs)
        if self.error:
            raise self.error
        evaluator = kwargs["evaluatorId"]
        if evaluator in self.errors:
            return {"evaluationResults": [{"evaluatorId": evaluator, **self.errors[evaluator]}]}
        value, label = self.scores[evaluator]
        return {"evaluationResults": [{"evaluatorId": evaluator, "value": value, "label": label,
                                       "explanation": f"{evaluator} explained"}]}


class AgentcoreJudgeTest(unittest.TestCase):
    def test_calls_the_4_built_in_judges_1_per_call_by_id(self):
        client = FakeClient()
        agentcore_judge(client)(CASE, OBS)
        self.assertEqual([c["evaluatorId"] for c in client.calls], [
            "Builtin.Faithfulness", "Builtin.Correctness", "Builtin.ResponseRelevance", "Builtin.Refusal"])
        for call in client.calls:
            self.assertFalse(call["evaluatorId"].startswith("arn:"))
            self.assertEqual(len(call["evaluationInput"]["sessionSpans"]), 3)

    def test_returns_the_scores_labels_and_the_faithfulness_reason(self):
        score = agentcore_judge(FakeClient(scores={"Builtin.Faithfulness": (0.75, "Generally Yes"),
                                                   "Builtin.Refusal": (1.0, "Yes")}))(CASE, OBS)
        self.assertEqual(score, JudgeScore(faithfulness=0.75, correctness=1.0, relevance=0.5, refusal="Yes",
                                           reason="Builtin.Faithfulness explained"))

    def test_correctness_gets_the_expected_answer_with_the_spans_session_and_trace_ids(self):
        client = FakeClient()
        agentcore_judge(client)(CASE, OBS)
        correctness = next(c for c in client.calls if c["evaluatorId"] == "Builtin.Correctness")
        spans = correctness["evaluationInput"]["sessionSpans"]
        (reference,) = correctness["evaluationReferenceInputs"]
        self.assertEqual(reference["context"]["spanContext"], {
            "sessionId": spans[0]["attributes"]["session.id"], "traceId": spans[0]["traceId"]})
        self.assertEqual(reference["expectedResponse"]["text"], "The answer states: 90 days.")

    def test_the_other_judges_get_no_reference_input(self):
        client = FakeClient()
        agentcore_judge(client)(CASE, OBS)
        for call in client.calls:
            if call["evaluatorId"] != "Builtin.Correctness":
                self.assertNotIn("evaluationReferenceInputs", call)

    def test_a_case_without_an_expected_answer_skips_correctness(self):
        client = FakeClient()
        case = {k: v for k, v in CASE.items() if k != "expectAnswerContains"}
        score = agentcore_judge(client)(case, OBS)
        self.assertNotIn("Builtin.Correctness", [c["evaluatorId"] for c in client.calls])
        self.assertIsNone(score.correctness)

    def test_every_call_uses_one_session_and_a_new_session_per_case(self):
        client = FakeClient()
        judge = agentcore_judge(client)
        judge(CASE, OBS)
        judge(CASE, OBS)
        sessions = [c["evaluationInput"]["sessionSpans"][0]["attributes"]["session.id"] for c in client.calls]
        self.assertEqual(len(set(sessions[:4])), 1)
        self.assertEqual(len(set(sessions[4:])), 1)
        self.assertNotEqual(sessions[0], sessions[4])

    def test_a_client_error_is_a_judge_error(self):
        with self.assertRaises(JudgeError):
            agentcore_judge(FakeClient(error=RuntimeError("AccessDenied")))(CASE, OBS)

    def test_a_result_without_a_value_is_a_judge_error_never_a_zero(self):
        client = FakeClient(errors={"Builtin.Faithfulness": {"errorMessage": "model throttled"}})
        with self.assertRaisesRegex(JudgeError, "Builtin.Faithfulness"):
            agentcore_judge(client)(CASE, OBS)

    def test_an_empty_result_list_is_a_judge_error(self):
        class Empty(FakeClient):
            def evaluate(self, **kwargs):
                return {"evaluationResults": []}

        with self.assertRaises(JudgeError):
            agentcore_judge(Empty())(CASE, OBS)


if __name__ == "__main__":
    unittest.main()
