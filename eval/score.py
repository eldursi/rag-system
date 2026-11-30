"""Offline gate: score a live run's observations file against the evaluation set and the pass marks (D-83).

  python3 score.py --observations <run.json> [--set evaluation_set.json] [--pass-marks pass_marks.json]
                   [--judge agentcore] [--region eu-west-1]

The default set and pass marks are the company files in `eval/company/` when they exist (ticket 88), else the
sample files next to this script.

The observations file is what `run_live_eval.mjs` writes (EVAL_OBSERVATIONS_OUT) or what the
scheduled runner Lambda logs. Without `--judge` (or EVAL_JUDGE) it needs no AWS, no boto3 and no
network, which is why CI can run it. With `--judge agentcore` it calls the 4 AgentCore built-in
judges per answered case (D-155): Faithfulness gates, Correctness and relevance are reported, and
the Refusal label is printed for information only.

Exit codes: 0 every category with a pass mark meets it; 1 a category is below its pass mark (a measured
result); 2 inconclusive (a case has no answer or no judge verdict) or a usage error.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys

from builtin_judges import bedrock_agentcore_judge
from scoring import score_run

HERE = pathlib.Path(__file__).parent
JUDGES = ("agentcore",)


def eval_file(eval_dir: pathlib.Path, name: str) -> pathlib.Path:
    """The deployer's company file (`eval/company/<name>`, ticket 88) when it exists, else the sample file."""
    company = eval_dir / "company" / name
    return company if company.exists() else eval_dir / name


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--observations", required=True, type=pathlib.Path)
    ap.add_argument("--set", default=eval_file(HERE, "evaluation_set.json"), type=pathlib.Path)
    ap.add_argument("--pass-marks", default=eval_file(HERE, "pass_marks.json"), type=pathlib.Path)
    ap.add_argument("--judge", default=os.environ.get("EVAL_JUDGE"), help="opt-in judge: agentcore")
    ap.add_argument("--region", default="eu-west-1")
    args = ap.parse_args(argv)

    judge = None
    if args.judge:
        if args.judge not in JUDGES:
            ap.error(f"--judge must be one of: {', '.join(JUDGES)} (got {args.judge!r})")
        try:
            judge = bedrock_agentcore_judge(args.region)
        except ImportError as e:
            ap.error(f"--judge agentcore needs the AWS SDK (pip install boto3): {e}")

    report = score_run(
        json.loads(args.observations.read_text()),
        json.loads(args.set.read_text()),
        json.loads(args.pass_marks.read_text()),
        judge,
    )
    for r in report["results"]:
        print(f"  [{'PASS' if r.passed else 'FAIL'}] {r.case_id} ({r.category}): {r.detail}")
        if r.judge is not None:
            j = r.judge
            print(f"         faithfulness={j.faithfulness}  correctness={j.correctness}  relevance={j.relevance}  refusal={j.refusal}")
    print("\n=== per-category ===")
    for cat, c in report["categories"].items():
        mark = c["pass_mark"] if c["pass_mark"] is not None else "-"
        judged = "" if c["faithfulness"] is None else (
            f"  faithfulness={c['faithfulness']}  correctness={c['correctness']}  relevance={c['relevance']}")
        print(f"  {cat:18} {c['passed']}/{c['total']}  acc={c['accuracy']}  pass_mark={mark}{judged}  {'OK' if c['ok'] else 'BELOW PASS MARK'}")
    if report["inconclusive"]:
        print(f"\nINCONCLUSIVE: no scorable answer for {', '.join(report['inconclusive'])}.")
        print("An HTTP error, a timeout, a missing case or no judge verdict is not answer quality.")
        return 2
    print(f"\nGATE: {'PASSED' if report['passed'] else 'FAILED'}")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
