"""The offline gate the CI `eval-gate` job runs: exit 0 at the pass marks, 1 below a pass mark, 2 inconclusive."""
import contextlib
import io
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
FIXTURES = ROOT / "fixtures"


def run_score(observations: pathlib.Path, *extra: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(ROOT / "score.py"),
         "--set", str(FIXTURES / "evaluation_set.json"),
         "--pass-marks", str(FIXTURES / "pass_marks.json"),
         "--observations", str(observations), *extra],
        capture_output=True, text=True,
    )


class OfflineGate(unittest.TestCase):
    def test_a_run_at_its_bars_passes(self):
        proc = run_score(FIXTURES / "observations-at-pass-mark.json")
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        self.assertIn("GATE: PASSED", proc.stdout)

    def test_a_below_bar_run_fails_and_names_the_category(self):
        proc = run_score(FIXTURES / "observations-below-pass-mark.json")
        self.assertEqual(proc.returncode, 1, proc.stdout + proc.stderr)
        self.assertRegex(proc.stdout, r"refusal .*BELOW PASS MARK")
        self.assertIn("GATE: FAILED", proc.stdout)

    def test_a_run_with_an_unanswered_case_is_inconclusive_not_below_bar(self):
        observations = json.loads((FIXTURES / "observations-at-pass-mark.json").read_text())
        observations["cases"][0] = {"id": observations["cases"][0]["id"], "httpStatus": 429}
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / "obs.json"
            path.write_text(json.dumps(observations))
            proc = run_score(path)
        self.assertEqual(proc.returncode, 2, proc.stdout + proc.stderr)
        self.assertIn("INCONCLUSIVE", proc.stdout)

    def test_without_the_opt_in_the_scorer_needs_no_boto3_and_makes_no_client_call(self):
        # The CI eval-gate job has no AWS SDK. Blocking boto3 makes any import of it fail.
        code = ("import runpy, sys; sys.modules['boto3'] = None; sys.argv = sys.argv[1:]; "
                "runpy.run_path(sys.argv[0], run_name='__main__')")
        env = {k: v for k, v in os.environ.items() if k != "EVAL_JUDGE"}
        proc = subprocess.run(
            [sys.executable, "-c", code, str(ROOT / "score.py"),
             "--set", str(FIXTURES / "evaluation_set.json"), "--pass-marks", str(FIXTURES / "pass_marks.json"),
             "--observations", str(FIXTURES / "observations-at-pass-mark.json")],
            capture_output=True, text=True, env=env,
        )
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)

    def test_the_agentcore_judge_without_boto3_is_a_usage_error_that_says_so(self):
        code = ("import runpy, sys; sys.modules['boto3'] = None; sys.argv = sys.argv[1:]; "
                "runpy.run_path(sys.argv[0], run_name='__main__')")
        proc = subprocess.run(
            [sys.executable, "-c", code, str(ROOT / "score.py"),
             "--set", str(FIXTURES / "evaluation_set.json"), "--pass-marks", str(FIXTURES / "pass_marks.json"),
             "--observations", str(FIXTURES / "observations-at-pass-mark.json"), "--judge", "agentcore"],
            capture_output=True, text=True,
        )
        self.assertEqual(proc.returncode, 2)
        self.assertIn("boto3", proc.stderr)

    def test_an_unknown_judge_is_a_usage_error(self):
        proc = run_score(FIXTURES / "observations-at-pass-mark.json", "--judge", "my-own")
        self.assertEqual(proc.returncode, 2)
        self.assertIn("agentcore", proc.stderr)

    def test_the_old_judge_model_flag_is_gone(self):
        proc = run_score(FIXTURES / "observations-at-pass-mark.json", "--judge-model-arn", "arn:x")
        self.assertEqual(proc.returncode, 2)


class AgentcoreJudgeRun(unittest.TestCase):
    """`--judge agentcore` with a fake client: the CLI prints Faithfulness and the Refusal label per case."""

    def _run(self, faithfulness, refusal="No"):
        sys.path.insert(0, str(ROOT))
        import score
        from builtin_judges import JudgeScore

        def fake_judge(case, observation):
            return JudgeScore(faithfulness, 1.0, 0.5, refusal, "reason")

        out = io.StringIO()
        with mock.patch.object(score, "bedrock_agentcore_judge", return_value=fake_judge), \
                contextlib.redirect_stdout(out):
            code = score.main(["--set", str(FIXTURES / "evaluation_set.json"), "--pass-marks", str(FIXTURES / "pass_marks.json"),
                               "--observations", str(FIXTURES / "observations-at-pass-mark.json"),
                               "--judge", "agentcore"])
        return code, out.getvalue()

    def test_faithfulness_and_the_refusal_label_are_printed_per_case(self):
        code, out = self._run(1.0, refusal="Yes")
        self.assertEqual(code, 0, out)
        self.assertIn("faithfulness=1.0", out)
        self.assertIn("refusal=Yes", out)

    def test_a_faithfulness_of_075_fails_the_gate(self):
        code, out = self._run(0.75)
        self.assertEqual(code, 1, out)
        self.assertIn("GATE: FAILED", out)


class CompanySet(unittest.TestCase):
    """Ticket 88: the deployer's company set at `eval/company/` wins over the sample set when it exists."""

    def _run(self, eval_dir: pathlib.Path) -> int:
        sys.path.insert(0, str(ROOT))
        import score

        with mock.patch.object(score, "HERE", eval_dir), contextlib.redirect_stdout(io.StringIO()):
            return score.main(["--observations", str(FIXTURES / "observations-at-pass-mark.json")])

    def test_the_scorer_uses_the_company_set_and_pass_marks_when_they_exist(self):
        with tempfile.TemporaryDirectory() as tmp:
            eval_dir = pathlib.Path(tmp)
            # The sample pass marks ask for every factual case: the fixture run is below them.
            (eval_dir / "evaluation_set.json").write_text((FIXTURES / "evaluation_set.json").read_text())
            (eval_dir / "pass_marks.json").write_text(json.dumps({"factual": 1.0, "refusal": 1.0}))
            self.assertEqual(self._run(eval_dir), 1)
            (eval_dir / "company").mkdir()
            (eval_dir / "company" / "evaluation_set.json").write_text((FIXTURES / "evaluation_set.json").read_text())
            (eval_dir / "company" / "pass_marks.json").write_text((FIXTURES / "pass_marks.json").read_text())
            self.assertEqual(self._run(eval_dir), 0)


if __name__ == "__main__":
    unittest.main()
