"""D-153: the trial runner's pure parts - reading job results and drawing the side-by-side table."""
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from compare_judges import comparison_table, scores_from_job_output  # noqa: E402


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
