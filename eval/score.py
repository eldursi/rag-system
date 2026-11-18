"""Offline gate: score a live run's observations file against the golden set and the bars (D-83).

  python3 score.py --observations <run.json> [--golden golden_set.json] [--bars bars.json]
                   [--judge-model-arn <eu. inference profile ARN>] [--region eu-west-1]

The observations file is what `run_live_eval.mjs` writes (EVAL_OBSERVATIONS_OUT) or what the
scheduled runner Lambda logs. Without `--judge-model-arn` (or EVAL_JUDGE_MODEL_ARN) it needs no AWS
and no network, which is why CI can run it. With one, it adds LLM-judge faithfulness and relevance.

Exit codes: 0 every barred category meets its bar; 1 a category is below its bar (a measured
result); 2 inconclusive (a case has no answer or no judge verdict) or a usage error.
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys

from judge import bedrock_judge_model, judge_answer
from scoring import score_run

HERE = pathlib.Path(__file__).parent


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--observations", required=True, type=pathlib.Path)
    ap.add_argument("--golden", default=HERE / "golden_set.json", type=pathlib.Path)
    ap.add_argument("--bars", default=HERE / "bars.json", type=pathlib.Path)
    ap.add_argument("--judge-model-arn", default=os.environ.get("EVAL_JUDGE_MODEL_ARN"))
    ap.add_argument("--region", default="eu-west-1")
    args = ap.parse_args()

    judge = None
    if args.judge_model_arn:
        try:
            model = bedrock_judge_model(args.judge_model_arn, args.region)
        except ValueError as e:
            ap.error(str(e))
        judge = lambda question, answer, sources: judge_answer(model, question, answer, sources)  # noqa: E731

    report = score_run(
        json.loads(args.observations.read_text()),
        json.loads(args.golden.read_text()),
        json.loads(args.bars.read_text()),
        judge,
    )
    for r in report["results"]:
        print(f"  [{'PASS' if r.passed else 'FAIL'}] {r.case_id} ({r.category}): {r.detail}")
    print("\n=== per-category ===")
    for cat, c in report["categories"].items():
        bar = c["bar"] if c["bar"] is not None else "-"
        judged = "" if c["faithfulness"] is None else f"  faithfulness={c['faithfulness']}  relevance={c['relevance']}"
        print(f"  {cat:18} {c['passed']}/{c['total']}  acc={c['accuracy']}  bar={bar}{judged}  {'OK' if c['ok'] else 'BELOW BAR'}")
    if report["inconclusive"]:
        print(f"\nINCONCLUSIVE: no scorable answer for {', '.join(report['inconclusive'])}.")
        print("An HTTP error, a timeout, a missing case or no judge verdict is not answer quality.")
        return 2
    print(f"\nGATE: {'PASSED' if report['passed'] else 'FAILED'}")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
