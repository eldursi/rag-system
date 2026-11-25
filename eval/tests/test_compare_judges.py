"""D-153: the trial runner's pure parts - reading job results and drawing the side-by-side table."""
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from compare_judges import comparison_table, run_agentcore, scores_from_job_output  # noqa: E402


class JobOutputTest(unittest.TestCase):
    def test_finds_metric_scores_wherever_the_record_nests_them(self):
        record = {"conversationTurns": [{"prompt": {"content": [{"text": "q"}]},
                                         "results": [{"metricName": "Builtin.Faithfulness", "result": 0.8},
                                                     {"metricName": "Builtin.CitationPrecision", "result": 1}]}]}
        self.assertEqual(scores_from_job_output(record),
                         {"Builtin.Faithfulness": 0.8, "Builtin.CitationPrecision": 1.0})

    def test_skips_a_metric_without_a_number(self):
        record = {"results": [{"metricName": "Builtin.Correctness", "result": None, "errorMessage": "x"}]}
        self.assertEqual(scores_from_job_output(record), {})


class FakeAgentCore:
    def __init__(self):
        self.calls = []

    def evaluate(self, **kwargs):
        self.calls.append(kwargs)
        return {"evaluationResults": [{"value": 0.5, "explanation": "why", "tokenUsage": {"totalTokens": 7}}]}


class AgentCoreTest(unittest.TestCase):
    ARN = "arn:aws:bedrock-agentcore:eu-west-1:1:evaluator/rag_grounded_answer-fk8IGf395i"
    CASE = {"id": "f1", "query": "q"}
    OBS = {"f1": {"answer": "a", "refused": False, "citations": [{"snippet": "s", "sourceUri": "u"}]}}

    def test_evaluator_id_is_the_id_not_the_arn(self):
        # Evaluate rejects an ARN: evaluatorId pattern is Builtin.x | ThirdParty.x.y | name-<10 chars>.
        client = FakeAgentCore()
        run_agentcore([self.CASE], self.OBS, agentcore=client, judge_arn=self.ARN)
        ids = [c["evaluatorId"] for c in client.calls]
        self.assertIn("rag_grounded_answer-fk8IGf395i", ids)
        self.assertFalse(any(i.startswith("arn:") for i in ids))

    def test_keeps_the_explanation_and_tokens_of_each_call(self):
        client, details = FakeAgentCore(), {}
        run_agentcore([self.CASE], self.OBS, agentcore=client, judge_arn=self.ARN, details=details)
        self.assertEqual(details["f1"]["rag_grounded_answer-fk8IGf395i"],
                         {"explanation": "why", "tokenUsage": {"totalTokens": 7}})


class TableTest(unittest.TestCase):
    def test_1_row_per_case_and_1_column_per_score(self):
        table = comparison_table({
            "f1": {"A": {"Builtin.Faithfulness": 1.0}, "B": {"Builtin.Faithfulness": 0.5, "rag_grounded_answer": 1.0}},
            "r1": {"A": {}, "B": {"Builtin.Refusal": 1.0}},
        })
        lines = table.splitlines()
        self.assertIn("| case |", lines[0])
        self.assertIn("A Builtin.Faithfulness", lines[0])
        self.assertIn("B rag_grounded_answer", lines[0])
        self.assertEqual(len(lines), 4)  # header, rule, 2 cases
        self.assertIn("| r1 | - |", lines[3])


if __name__ == "__main__":
    unittest.main()
