"""The offline gate the CI `eval-gate` job runs: exit 0 at bar, 1 below bar, 2 inconclusive."""
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
FIXTURES = ROOT / "fixtures"


def run_score(observations: pathlib.Path, *extra: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(ROOT / "score.py"),
         "--golden", str(FIXTURES / "golden.json"),
         "--bars", str(FIXTURES / "bars.json"),
         "--observations", str(observations), *extra],
        capture_output=True, text=True,
    )


class OfflineGate(unittest.TestCase):
    def test_a_run_at_its_bars_passes(self):
        proc = run_score(FIXTURES / "observations-at-bar.json")
        self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
        self.assertIn("GATE: PASSED", proc.stdout)

    def test_a_below_bar_run_fails_and_names_the_category(self):
        proc = run_score(FIXTURES / "observations-below-bar.json")
        self.assertEqual(proc.returncode, 1, proc.stdout + proc.stderr)
        self.assertRegex(proc.stdout, r"refusal .*BELOW BAR")
        self.assertIn("GATE: FAILED", proc.stdout)

    def test_a_run_with_an_unanswered_case_is_inconclusive_not_below_bar(self):
        observations = json.loads((FIXTURES / "observations-at-bar.json").read_text())
        observations["cases"][0] = {"id": observations["cases"][0]["id"], "httpStatus": 429}
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / "obs.json"
            path.write_text(json.dumps(observations))
            proc = run_score(path)
        self.assertEqual(proc.returncode, 2, proc.stdout + proc.stderr)
        self.assertIn("INCONCLUSIVE", proc.stdout)

    def test_a_non_eu_judge_model_is_refused_before_scoring(self):
        proc = run_score(
            FIXTURES / "observations-at-bar.json",
            "--judge-model-arn", "arn:aws:bedrock:us-east-1:111122223333:inference-profile/us.provider.model-v1:0",
        )
        self.assertEqual(proc.returncode, 2)
        self.assertIn("eu. inference profile", proc.stderr)


if __name__ == "__main__":
    unittest.main()
