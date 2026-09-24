"""Eval harness runner (ticket #15 scaffold). Runs the starter set against a LIVE knowledge base and
exits non-zero if any category falls below its placeholder bar. It is a diagnostic/regression
mechanic, not the P8b CI or endorsed-general-use gate until a harvested real-query set, calibrated
judge and approved general-use record exist.

  python3 eval/run_eval.py --kb-id <KB_ID> --backend s3-vectors [--region eu-west-1]
                           [--query-fn <queryLambdaName>] [--top-k 5]

- Retrieval cases use bedrock-agent-runtime `Retrieve` and check the expected source doc is in the
  top-k results (deterministic, no model needed).
- `--backend` is REQUIRED and has no default, because the two engines take different requests and
  the wrong one silently scores a different system than the one users hit. The parameters come from
  `contracts/retrieval-parameters.contract.json`, which the serving adapter is tested against - see
  that file for why a comment was not enough. This mirrors D-33: the serving path likewise refuses
  to default its engine.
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


CONTRACT = json.loads(
    (HERE.parent / "contracts" / "retrieval-parameters.contract.json").read_text()
)

BACKENDS = tuple(k for k in CONTRACT if not k.startswith("_"))


def retrieval_configuration(backend: str, top_k: int | None = None) -> dict | None:
    """The `retrievalConfiguration` to send for this engine, or None when it takes none.

    Sourced from the contract file rather than written out here, so a change to the serving path's
    breadth or deprecation filter cannot leave the harness scoring the old parameters. `top_k`
    overrides the contract's breadth ONLY when the caller asked for one explicitly; the default is
    production's own value, not a number chosen for convenience.
    """
    spec = CONTRACT[backend]
    if not spec["acceptsVectorSearchConfiguration"]:
        # The legacy MANAGED KB rejects this block outright (400, "use managedSearchConfiguration
        # instead"), so the only honest request is none - and its scores are therefore NOT
        # comparable to the S3 Vectors engine's. ADR-0017 retires this engine at cutover.
        return None
    vsc = dict(spec["vectorSearchConfiguration"])
    if top_k is not None:
        vsc["numberOfResults"] = top_k
    return {"vectorSearchConfiguration": vsc}


def _retrieve_uris(client, kb_id: str, query: str, backend: str, top_k: int | None) -> list[str]:
    # Ask the engine for the breadth we want rather than over-fetching and slicing: retrieval
    # ranking within a k-sized candidate set is not the first k of a larger one, so a client-side
    # slice does not reproduce what the serving path sees.
    request = {"knowledgeBaseId": kb_id, "retrievalQuery": {"text": query}}
    config = retrieval_configuration(backend, top_k)
    if config is not None:
        request["retrievalConfiguration"] = config
    resp = client.retrieve(**request)
    uris: list[str] = []
    for r in resp.get("retrievalResults", []):
        uri = (r.get("location") or {}).get("s3Location", {}).get("uri")
        if uri:
            uris.append(uri)
    if config is not None:
        # The engine was asked for the breadth we want and honoured it; re-slicing here would only
        # let a client-side number disagree with the request that was actually sent.
        return uris
    # A MANAGED KB ignores the breadth request, so the bound has to be applied here. It must use
    # the CONTRACT's breadth when no --top-k was given: `top_k or len(uris)` applied no bound at
    # all on that path (top_k is None by default) while the comment claimed otherwise, and `or`
    # also turned `--top-k 0` into "return everything" - the inverse of what was asked.
    bound = top_k if top_k is not None else CONTRACT["s3-vectors"]["vectorSearchConfiguration"]["numberOfResults"]
    return uris[:bound]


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
    ap.add_argument(
        "--backend",
        required=True,
        choices=BACKENDS,
        help="which engine the KB is (no default: the wrong one scores a different system)",
    )
    ap.add_argument(
        "--top-k",
        type=int,
        default=None,
        help="override retrieval breadth; default is the serving path's own value",
    )
    args = ap.parse_args()
    # Bedrock documents numberOfResults as 1-100. Reject out-of-range here so the run fails on the
    # command line rather than with a ValidationException traceback partway through the golden set,
    # after it has already spent cap units.
    if args.top_k is not None and not 1 <= args.top_k <= 100:
        ap.error("--top-k must be between 1 and 100 (Bedrock's documented numberOfResults range)")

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
            obs = Observation(
                retrieved_uris=tuple(
                    _retrieve_uris(agent_rt, args.kb_id, case["query"], args.backend, args.top_k)
                )
            )
        r = score_case(case, obs)
        results.append(r)
        print(f"  [{'PASS' if r.passed else 'FAIL'}] {r.case_id} ({r.category}): {r.detail}")

    report = aggregate(results, bars)
    print("\n=== per-category ===")
    for cat, c in report["categories"].items():
        bar = c["bar"] if c["bar"] is not None else "-"
        print(f"  {cat:18} {c['passed']}/{c['total']}  acc={c['accuracy']}  bar={bar}  {'OK' if c['ok'] else 'BELOW BAR'}")
    # Name the engine and the exact parameters in the output. A recorded score that does not say
    # what it measured cannot be checked later against what the serving path was doing at the time.
    print(f"\nengine: {args.backend}  retrievalConfiguration: {retrieval_configuration(args.backend, args.top_k)}")
    print(f"LAUNCH GATE: {'PASSED' if report['passed'] else 'FAILED'}")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
