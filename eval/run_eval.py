"""Eval harness runner (ticket #15 scaffold). Runs the starter set against a LIVE knowledge base and
exits non-zero if any category falls below its placeholder bar. It is a diagnostic/regression
mechanic, not the P8b CI or endorsed-general-use gate until a harvested real-query set, calibrated
judge and approved general-use record exist.

  python3 eval/run_eval.py --kb-id <KB_ID> [--region eu-west-1] [--query-fn <queryLambdaName>] [--top-k 5]

- Retrieval cases use bedrock-agent-runtime `Retrieve` and check the expected source doc is in the
  top-k results (deterministic, no model needed).
- Refusal cases need the full /query answer path: pass --query-fn to invoke the query Lambda and
  check `refused`. Without it, refusal cases are reported as NOT EXERCISED (and fail their bar, so
  CI stays honest rather than silently green).

Scoring is the pure `scoring` module (unit-tested separately). boto3 comes from the environment.
"""
from __future__ import annotations

import argparse
import json
import pathlib
import sys

from scoring import Observation, aggregate, score_case

HERE = pathlib.Path(__file__).parent


def _retrieve_uris(client, kb_id: str, query: str, top_k: int) -> list[str]:
    # No retrievalConfiguration: a MANAGED KB rejects vectorSearchConfiguration ("use
    # managedSearchConfiguration instead") - and the production adapter likewise sends none and
    # relies on the managed default. We take the default ranking and slice to top_k client-side.
    resp = client.retrieve(knowledgeBaseId=kb_id, retrievalQuery={"text": query})
    uris: list[str] = []
    for r in resp.get("retrievalResults", []):
        uri = (r.get("location") or {}).get("s3Location", {}).get("uri")
        if uri:
            uris.append(uri)
    return uris[:top_k]


def _refused(lambda_client, fn: str, query: str, case_id: str) -> bool:
    event = {
        "body": json.dumps({"text": query}),
        "headers": {"x-idempotency-key": f"eval-{case_id}"},
        "requestContext": {"identity": {"sourceIp": "203.0.113.5"}},
    }
    out = lambda_client.invoke(FunctionName=fn, Payload=json.dumps(event).encode())
    payload = json.loads(out["Payload"].read())
    body = json.loads(payload.get("body", "{}"))
    return bool(body.get("refused"))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--kb-id", required=True)
    ap.add_argument("--region", default="eu-west-1")
    ap.add_argument("--query-fn", default=None, help="query Lambda name (enables refusal cases)")
    ap.add_argument("--top-k", type=int, default=5)
    args = ap.parse_args()

    import boto3  # lazy so unit tests don't need it

    agent_rt = boto3.client("bedrock-agent-runtime", region_name=args.region)
    lambda_client = boto3.client("lambda", region_name=args.region) if args.query_fn else None

    golden = json.loads((HERE / "golden_set.json").read_text())
    bars = {k: v for k, v in json.loads((HERE / "bars.json").read_text()).items() if isinstance(v, (int, float))}

    results = []
    for case in golden["cases"]:
        if case.get("shouldRefuse"):
            refused = _refused(lambda_client, args.query_fn, case["query"], case["id"]) if lambda_client else None
            obs = Observation(refused=refused)
        else:
            obs = Observation(retrieved_uris=tuple(_retrieve_uris(agent_rt, args.kb_id, case["query"], args.top_k)))
        r = score_case(case, obs)
        results.append(r)
        print(f"  [{'PASS' if r.passed else 'FAIL'}] {r.case_id} ({r.category}): {r.detail}")

    report = aggregate(results, bars)
    print("\n=== per-category ===")
    for cat, c in report["categories"].items():
        bar = c["bar"] if c["bar"] is not None else "-"
        print(f"  {cat:18} {c['passed']}/{c['total']}  acc={c['accuracy']}  bar={bar}  {'OK' if c['ok'] else 'BELOW BAR'}")
    print(f"\nLAUNCH GATE: {'PASSED' if report['passed'] else 'FAILED'}")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
