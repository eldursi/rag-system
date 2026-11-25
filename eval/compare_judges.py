#!/usr/bin/env python3
"""Run the 2 AWS judges side by side on golden-set answers (D-153, ticket 73).

Input: an observations document from `pnpm run eval:live` (each case went through the deployed
/query) and the trial resources of `--context evalTrial=on` (stack outputs EvalTrialBucket,
EvalTrialJobRoleArn, EvalTrialJudgeArn).

Judge A: 1 Bedrock RAG evaluation job with our own answers (CreateEvaluationJob, applicationType
RagEvaluation, precomputedRagSourceConfig). Judge B: AgentCore Evaluations, `Evaluate` per case with
built-in judges and our custom judge. Output: 1 JSON file and a Markdown table, 1 row per case.

Each Evaluate call and the job spend Bedrock tokens (cents for 5 cases). No /query call is made here.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import uuid
from typing import Any, Iterable, Mapping

from aws_judges import agentcore_spans, rag_eval_record, select_cases

JOB_METRICS = [
    "Builtin.Correctness", "Builtin.Completeness", "Builtin.Faithfulness", "Builtin.Helpfulness",
    "Builtin.Refusal", "Builtin.CitationPrecision", "Builtin.CitationCoverage",
]
AGENTCORE_BUILTINS = ["Builtin.Faithfulness", "Builtin.Correctness", "Builtin.ResponseRelevance", "Builtin.Refusal"]


def scores_from_job_output(record: Any) -> dict[str, float]:
    """Every {metricName, result} pair in 1 output record, wherever it nests."""
    found: dict[str, float] = {}

    def walk(node: Any) -> None:
        if isinstance(node, Mapping):
            name, value = node.get("metricName"), node.get("result")
            if isinstance(name, str) and isinstance(value, (int, float)) and not isinstance(value, bool):
                found[name] = float(value)
            for child in node.values():
                walk(child)
        elif isinstance(node, list):
            for child in node:
                walk(child)

    walk(record)
    return found


def comparison_table(results: Mapping[str, Mapping[str, Mapping[str, float]]]) -> str:
    """Markdown: 1 row per case, 1 column per judge and score."""
    columns = sorted({(judge, metric) for per_case in results.values() for judge, scores in per_case.items()
                      for metric in scores})
    header = "| case | " + " | ".join(f"{judge} {metric}" for judge, metric in columns) + " |"
    rule = "|---|" + "---|" * len(columns)
    rows = [
        f"| {case} | " + " | ".join(
            (f"{per_case.get(judge, {})[metric]:.2f}" if metric in per_case.get(judge, {}) else "-")
            for judge, metric in columns) + " |"
        for case, per_case in results.items()
    ]
    return "\n".join([header, rule, *rows])


def _session_id(case_id: str) -> str:
    return f"golden-{case_id}-{uuid.uuid4().hex}"  # 33+ characters, like an AgentCore session id


def run_bedrock_job(cases: list[dict[str, Any]], observations: Mapping[str, Mapping[str, Any]], *, s3: Any, bedrock: Any,
                    bucket: str, role_arn: str, judge_model: str, run_id: str, with_citations: bool) -> dict[str, dict[str, float]]:
    """Judge A: write the dataset, start 1 job, wait, read the scores per case (by dataset line order)."""
    prefix = f"trial/{run_id}"
    lines = [json.dumps(rag_eval_record(c, observations[c["id"]], source_id="rag-system-dev", with_citations=with_citations))
             for c in cases]
    s3.put_object(Bucket=bucket, Key=f"{prefix}/dataset.jsonl", Body=("\n".join(lines) + "\n").encode())
    metrics = JOB_METRICS if with_citations else [m for m in JOB_METRICS if "Citation" not in m]
    job = bedrock.create_evaluation_job(
        jobName=f"rag-trial-{run_id}"[:63],
        roleArn=role_arn,
        applicationType="RagEvaluation",
        evaluationConfig={"automated": {
            "datasetMetricConfigs": [{
                "taskType": "QuestionAndAnswer",
                "dataset": {"name": "golden", "datasetLocation": {"s3Uri": f"s3://{bucket}/{prefix}/dataset.jsonl"}},
                "metricNames": metrics,
            }],
            "evaluatorModelConfig": {"bedrockEvaluatorModels": [{"modelIdentifier": judge_model}]},
        }},
        inferenceConfig={"ragConfigs": [{"precomputedRagSourceConfig": {
            "retrieveAndGenerateSourceConfig": {"ragSourceIdentifier": "rag-system-dev"}}}]},
        outputDataConfig={"s3Uri": f"s3://{bucket}/{prefix}/output/"},
    )
    arn = job["jobArn"]
    print(f"Judge A: job {arn} started", file=sys.stderr)
    while (status := bedrock.get_evaluation_job(jobIdentifier=arn)["status"]) in ("InProgress", "Stopping"):
        time.sleep(30)
    if status != "Completed":
        raise RuntimeError(f"Judge A: job ended {status}: {bedrock.get_evaluation_job(jobIdentifier=arn).get('failureMessages')}")
    records: list[Any] = []
    for obj in s3.list_objects_v2(Bucket=bucket, Prefix=f"{prefix}/output/").get("Contents", []):
        if obj["Key"].endswith(".jsonl"):
            body = s3.get_object(Bucket=bucket, Key=obj["Key"])["Body"].read().decode()
            records += [json.loads(line) for line in body.splitlines() if line.strip()]
    return {c["id"]: scores_from_job_output(r) for c, r in zip(cases, records)}


def run_agentcore(cases: list[dict[str, Any]], observations: Mapping[str, Mapping[str, Any]], *, agentcore: Any,
                  judge_arn: str, details: dict[str, dict[str, Any]] | None = None) -> dict[str, dict[str, float]]:
    """Judge B: Evaluate per case and per judge; a failed call is printed and skipped.

    `details`, when given, receives each call's explanation and token usage by case and judge name."""
    out: dict[str, dict[str, float]] = {}
    for case in cases:
        spans = agentcore_spans(case, observations[case["id"]], session_id=_session_id(case["id"]), start_ns=time.time_ns())
        scores: dict[str, float] = {}
        for evaluator in [*AGENTCORE_BUILTINS, judge_arn]:
            # Evaluate takes the evaluator id, not the ARN (its evaluatorId pattern rejects "arn:...").
            evaluator = evaluator.rsplit("/", 1)[-1]
            name = evaluator
            try:
                response = agentcore.evaluate(evaluatorId=evaluator, evaluationInput={"sessionSpans": spans})
            except Exception as error:  # noqa: BLE001 - the trial records every failure and goes on
                print(f"Judge B: {case['id']} {name}: {error}", file=sys.stderr)
                continue
            for result in response.get("evaluationResults", []):
                if isinstance(result.get("value"), (int, float)):
                    scores[name] = float(result["value"])
                    if details is not None:
                        details.setdefault(case["id"], {})[name] = {
                            "explanation": result.get("explanation"), "tokenUsage": result.get("tokenUsage")}
                elif result.get("errorMessage"):
                    print(f"Judge B: {case['id']} {name}: {result['errorMessage']}", file=sys.stderr)
        out[case["id"]] = scores
    return out


def main(argv: Iterable[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--observations", required=True)
    p.add_argument("--golden", default="eval/golden_set.json")
    p.add_argument("--cases", default="f1,f2,m1,m2,r1")
    p.add_argument("--bucket", required=True)
    p.add_argument("--job-role-arn", required=True)
    p.add_argument("--judge-arn", required=True, help="the custom AgentCore judge (stack output EvalTrialJudgeArn)")
    p.add_argument("--judge-model", required=True, help="the judge model of the Bedrock job, for example an eu. profile")
    p.add_argument("--with-citations", action="store_true", help="send citations and score citation precision and coverage")
    p.add_argument("--region", default="eu-west-1")
    p.add_argument("--out", default="judge-trial.json")
    args = p.parse_args(list(argv) if argv is not None else None)

    import boto3  # lazy: the unit tests need no AWS SDK

    golden = json.load(open(args.golden, encoding="utf-8"))
    observed = {o["id"]: o for o in json.load(open(args.observations, encoding="utf-8"))["cases"]}
    cases = select_cases(golden, [c.strip() for c in args.cases.split(",") if c.strip()])
    missing = [c["id"] for c in cases if c["id"] not in observed]
    if missing:
        raise SystemExit(f"no observation for: {', '.join(missing)}")
    run_id = time.strftime("%Y%m%d-%H%M%S")

    results: dict[str, dict[str, dict[str, float]]] = {c["id"]: {} for c in cases}
    a = run_bedrock_job(cases, observed, s3=boto3.client("s3", region_name=args.region),
                        bedrock=boto3.client("bedrock", region_name=args.region), bucket=args.bucket,
                        role_arn=args.job_role_arn, judge_model=args.judge_model, run_id=run_id,
                        with_citations=args.with_citations)
    b_details: dict[str, dict[str, Any]] = {}
    b = run_agentcore(cases, observed, agentcore=boto3.client("bedrock-agentcore", region_name=args.region),
                      judge_arn=args.judge_arn, details=b_details)
    for case_id in results:
        results[case_id] = {"A": a.get(case_id, {}), "B": b.get(case_id, {})}
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump({"runId": run_id, "results": results, "judgeBDetails": b_details}, f, indent=2)
    print(comparison_table(results))
    return 0


if __name__ == "__main__":
    sys.exit(main())
