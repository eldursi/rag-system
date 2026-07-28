#!/usr/bin/env python3
"""
Bake-off spike (Ticket #2 / docs/03 Step 1) - THE HINGE.

Runs ~20 categorised real questions through the Managed Knowledge Base in three
foundation-model configurations and records accuracy + cost + latency so the FM
decision (ADR-0004/0006), router scope, and cost posture can be locked:

  1. simple   -> Retrieve                (single-pass hybrid; the "simple lane")
  2. MANAGED  -> AgenticRetrieveStream, foundationModelType=MANAGED   (flat ~$0.006/q)
  3. CUSTOM-Haiku  -> AgenticRetrieveStream with a Haiku-class modelArn (token-metered)
  4. CUSTOM-Sonnet -> AgenticRetrieveStream with a Sonnet-class modelArn (token-metered)

This is a THROWAWAY spike (ADR-0001): console-or-boto3, NO CDK, NO src/ structure.
Its only job is to produce go/no-go evidence on the days-old managed core before we
scaffold anything around it.

ADR-0011 status - the agentic runtime shape is now verified against the public
`AgenticRetrieveStream` API reference plus current SDK service models
(@aws-sdk/client-bedrock-agent-runtime 3.1073.0 and botocore 1.43.34). Local AWS CLI
2.35.9 still does not expose the command because the CLI lags/does not cover these
streaming operations; do not use the CLI as the runtime source of truth.

Accuracy is HUMAN-judged: the script cannot grade answers. It writes each answer next to
its known-good expected answer into results.csv with a blank `score` column for you to
fill (1 = correct, 0.5 = partial, 0 = wrong), then re-run `--summarise` to tabulate.

Usage:
    pip install -r requirements.txt
    export AWS_REGION=eu-west-1
    # fill the CONFIG block below from docs/STEP0_CONSOLE_GATE.md findings, then:
    python bakeoff.py run         # runs all questions x configs, writes results.csv
    python bakeoff.py summarise   # re-reads results.csv (after you score it) and prints the table
"""

import csv
import json
import sys
import time
from pathlib import Path

import boto3
import botocore

MIN_BOTOCORE_VERSION = (1, 43, 34)

# --------------------------------------------------------------------------------------
# CONFIG - fill these from the console gate (docs/STEP0_CONSOLE_GATE.md). Do NOT guess.
# --------------------------------------------------------------------------------------
REGION = "eu-west-1"  # invariant: eu-west-1 only

# The KB created during Step 0 (console) with a MANAGED vector store.
KNOWLEDGE_BASE_ID = "REPLACE_ME"  # VERIFY(step0): paste the KB id from the console

# CUSTOM-mode model ARNs. Note the `eu.` inference-profile prefix may be REQUIRED in
# eu-west-1 (VERIFY(step0) §3) - paste exactly what `aws bedrock list-foundation-models`
# / list-inference-profiles returns for this account.
HAIKU_MODEL_ARN = "REPLACE_ME"   # e.g. arn:aws:bedrock:eu-west-1::inference-profile/eu.anthropic.claude-haiku-...
SONNET_MODEL_ARN = "REPLACE_ME"  # e.g. arn:aws:bedrock:eu-west-1::inference-profile/eu.anthropic.claude-sonnet-...

# Hard invariant (CLAUDE.md #5): agentic calls ALWAYS bound iterations; min 2, use 2-3.
MAX_AGENT_ITERATION = 2

# Pricing (USD), from the Bedrock pricing page captured in Step 0 (ADR-0006).
# Region-uniform at time of writing; re-confirm and reconcile against Cost Explorer.
PRICE_PER_UNDERLYING_RETRIEVE = 1.00 / 1000      # "$1.00 per 1,000 underlying Retrieve"
PRICE_PER_AGENTIC_CALL_MANAGED = 4.00 / 1000     # "$4.00 per 1,000 Agentic Retrieve calls" (MANAGED only)
PRICE_PER_SIMPLE_RETRIEVE = 1.00 / 1000          # standard Retrieve "$1.00 per 1,000 API calls"
QUESTIONS_FILE = Path(__file__).parent / "questions.json"  # copy questions.example.json -> questions.json
RESULTS_FILE = Path(__file__).parent / "results.csv"

# Configs under test. `api` selects the operation; CUSTOM rows carry a modelArn.
# POC DEFAULT = simple + MANAGED only -> total calls = len(questions) x 2 (keeps a small POC
# under ~20 calls). Uncomment the CUSTOM rows for the FULL FM bake-off (the MANAGED-vs-CUSTOM
# cost decision) - each added config costs another len(questions) calls and needs the
# *_MODEL_ARN filled above.
CONFIGS = [
    {"name": "simple",  "api": "retrieve", "model_arn": None},
    {"name": "MANAGED", "api": "agentic",  "model_arn": None},  # foundationModelType=MANAGED
    # {"name": "CUSTOM-Haiku",  "api": "agentic", "model_arn": HAIKU_MODEL_ARN},
    # {"name": "CUSTOM-Sonnet", "api": "agentic", "model_arn": SONNET_MODEL_ARN},
]

# --------------------------------------------------------------------------------------
# AWS calls - isolated so the VERIFY(step0) shapes live in one place, easy to correct.
# --------------------------------------------------------------------------------------
runtime = boto3.client("bedrock-agent-runtime", region_name=REGION)


# Runs the non-agentic Retrieve baseline so the bake-off can compare simple retrieval against
# managed/CUSTOM agentic paths on accuracy, cost, and latency.
def run_simple(question: str) -> dict:
    """Single-pass Retrieve (the simple tier). Cost is one standard retrieve."""
    resp = runtime.retrieve(
        knowledgeBaseId=KNOWLEDGE_BASE_ID,
        retrievalQuery={"text": question},
    )
    passages = resp.get("retrievalResults", [])
    # Retrieve returns passages, not a synthesised answer - show the top passage so a
    # human can judge whether the right evidence was found.
    answer = passages[0]["content"]["text"] if passages else "(no passages)"
    return {
        "answer": answer,
        "citations": len(passages),
        "cost": PRICE_PER_SIMPLE_RETRIEVE,
        "tokens_in": 0,
        "tokens_out": 0,
        "underlying": 1,
    }


# Runs one agentic-retrieval configuration so the bake-off can measure MANAGED vs CUSTOM
# behavior through the verified AgenticRetrieveStream shape before production adapters are written.
def run_agentic(question: str, model_arn: str | None) -> dict:
    """
    AgenticRetrieveStream in MANAGED (model_arn=None) or CUSTOM (model_arn set).

    Shape source: AWS API reference, @aws-sdk/client-bedrock-agent-runtime 3.1073.0, and
    botocore 1.43.34. The CLI does not expose the streaming command.
    """
    # foundationModelType=MANAGED unless a modelArn is supplied (invariant CLAUDE.md #7).
    fm_config = {"maxAgentIteration": MAX_AGENT_ITERATION}  # invariant #5: always set
    if model_arn:
        fm_config["foundationModelType"] = "CUSTOM"
        fm_config["foundationModelConfiguration"] = {
            "type": "BEDROCK_FOUNDATION_MODEL",
            "bedrockFoundationModelConfiguration": {
                "modelConfiguration": {"modelArn": model_arn},
            },
        }
    else:
        fm_config["foundationModelType"] = "MANAGED"

    resp = runtime.agentic_retrieve_stream(
        messages=[{"role": "user", "content": {"text": question}}],
        retrievers=[
            {
                "description": "primary managed knowledge base",
                "configuration": {
                    "knowledgeBase": {
                        "knowledgeBaseId": KNOWLEDGE_BASE_ID,
                    },
                },
            },
        ],
        agenticRetrieveConfiguration=fm_config,
        generateResponse=True,  # we want the synthesised Answer for accuracy judging
    )

    # The response is an event stream: iterate, collecting answer chunks, citations,
    # and a best-effort underlying-retrieve count from trace events.
    answer_parts: list[str] = []
    citations = 0
    underlying = 0
    tokens_in = tokens_out = 0
    cost_note = ""
    for event in resp.get("stream", []):
        if "responseEvent" in event:
            # streamed answer text chunks
            chunk = event["responseEvent"].get("text", "")
            answer_parts.append(chunk)
        elif "traceEvent" in event:
            attrs = event["traceEvent"].get("attributes", {})
            # Each retrieval sub-step is one underlying Retrieve -> drives MANAGED/CUSTOM cost.
            underlying += _retrieve_action_count(attrs)
        elif "result" in event:
            result = event["result"]
            generated = result.get("generatedResponse") or {}
            if generated.get("answer") and not answer_parts:
                answer_parts.append(generated["answer"])
            citations += len(generated.get("citations", []))

    underlying = max(underlying, 2)  # speculative + >=1 planned retrieve; floor at 2 (ADR-0006 "~2")

    # Cost per ADR-0006, mode-dependent:
    if model_arn:  # CUSTOM: underlying retrieves + your model's token bill
        # Current AgenticRetrieveStream model does not guarantee token usage in the event
        # stream. Keep the row-level estimate conservative and reconcile CUSTOM in Cost
        # Explorer before any ADR-0004/0006 decision.
        cost = underlying * PRICE_PER_UNDERLYING_RETRIEVE
        cost_note = "CUSTOM token bill not exposed by stream; reconcile in Cost Explorer"
    else:  # MANAGED: flat - one agentic call + underlying retrieves, NO token charge
        cost = PRICE_PER_AGENTIC_CALL_MANAGED + underlying * PRICE_PER_UNDERLYING_RETRIEVE
        cost_note = "MANAGED estimate from ADR-0006 pricing baseline"

    return {
        "answer": "".join(answer_parts) or "(no answer)",
        "citations": citations,
        "cost": cost,
        "tokens_in": tokens_in,
        "tokens_out": tokens_out,
        "underlying": underlying,
        "cost_note": cost_note,
    }


# Counts retrieval actions from AgenticRetrieveStream trace attributes so MANAGED cost estimates
# reflect the loop depth instead of assuming every question takes the same number of retrieves.
def _retrieve_action_count(attributes: dict) -> int:
    """Count retrieve actions represented by one trace event."""
    actions = attributes.get("actions") or []
    count = sum(1 for action in actions if "retrieve" in action)
    if count:
        return count
    return 1 if attributes.get("step") in {"Retrieval", "SpeculativeRetrieval"} else 0


# --------------------------------------------------------------------------------------
# Driver
# --------------------------------------------------------------------------------------
# Executes every question/config pair and writes raw results for human scoring, because answer
# quality cannot be judged safely by this throwaway script alone.
def run() -> None:
    _check_config()
    questions = json.loads(QUESTIONS_FILE.read_text())
    rows = []
    for q in questions:
        for cfg in CONFIGS:
            print(f"[{cfg['name']:14}] {q['category']:16} {q['question'][:60]}...")
            t0 = time.perf_counter()
            try:
                if cfg["api"] == "retrieve":
                    out = run_simple(q["question"])
                else:
                    out = run_agentic(q["question"], cfg["model_arn"])
                err = ""
            except Exception as exc:  # spike: surface the failure per row, keep going
                out = {"answer": f"ERROR: {exc}", "citations": 0, "cost": 0,
                       "tokens_in": 0, "tokens_out": 0, "underlying": 0,
                       "cost_note": ""}
                err = str(exc)
            latency = time.perf_counter() - t0
            rows.append({
                "id": q["id"], "category": q["category"], "config": cfg["name"],
                "question": q["question"], "expected": q["expected"],
                "answer": out["answer"], "citations": out["citations"],
                "cost_usd": round(out["cost"], 6), "latency_s": round(latency, 2),
                "tokens_in": out["tokens_in"], "tokens_out": out["tokens_out"],
                "cost_note": out["cost_note"],
                "score": "",  # <-- HUMAN fills this in (1 / 0.5 / 0), then run `summarise`
                "error": err,
            })

    fields = ["id", "category", "config", "question", "expected", "answer",
              "citations", "cost_usd", "latency_s", "tokens_in", "tokens_out",
              "cost_note", "score", "error"]
    with RESULTS_FILE.open("w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)
    print(f"\nWrote {len(rows)} rows to {RESULTS_FILE}.")
    print("Now SCORE the `score` column (1/0.5/0) by comparing answer vs expected, "
          "then: python bakeoff.py summarise")


# Aggregates the human-scored CSV so the team can choose the cheapest configuration that clears
# the documented accuracy bar.
def summarise() -> None:
    """Aggregate the human-scored results.csv into the per-config decision table."""
    rows = list(csv.DictReader(RESULTS_FILE.open()))
    configs = [c["name"] for c in CONFIGS]
    print(f"\n{'config':16} {'n':>3} {'accuracy':>9} {'avg $/q':>10} {'avg lat':>9}")
    print("-" * 50)
    for name in configs:
        sub = [r for r in rows if r["config"] == name]
        scored = [float(r["score"]) for r in sub if r["score"].strip() != ""]
        acc = f"{sum(scored) / len(scored):.0%}" if scored else "UNSCORED"
        avg_cost = sum(float(r["cost_usd"]) for r in sub) / len(sub) if sub else 0
        avg_lat = sum(float(r["latency_s"]) for r in sub) / len(sub) if sub else 0
        print(f"{name:16} {len(sub):>3} {acc:>9} {avg_cost:>10.5f} {avg_lat:>8.1f}s")
    # Monthly projection at the documented volume (docs/03 cost model: ~11k q/mo).
    print("\nProjected $/mo at 11,000 queries/mo (per ADR-0006 budget check, £600≈$760):")
    for name in configs:
        sub = [r for r in rows if r["config"] == name]
        if sub:
            avg_cost = sum(float(r["cost_usd"]) for r in sub) / len(sub)
            print(f"  {name:16} ~${avg_cost * 11000:,.0f}/mo")
    print("\nDecide: cheapest config that clears the accuracy bar (ADR-0004). "
          "Record the outcome in docs/03 + the relevant ADRs.")


# Fails fast when Step 0 evidence is missing, preventing placeholder IDs or unverified runtime
# shapes from producing misleading bake-off numbers.
def _check_config() -> None:
    """Fail fast with a clear message if the Step-0 values weren't filled in."""
    missing = []
    if KNOWLEDGE_BASE_ID == "REPLACE_ME":
        missing.append("KNOWLEDGE_BASE_ID")
    # Only require the model ARNs if an active CUSTOM config actually needs them (the POC
    # default has no CUSTOM rows, so the ARNs can stay as placeholders).
    if any(c["model_arn"] == "REPLACE_ME" for c in CONFIGS):
        missing.append("HAIKU_MODEL_ARN / SONNET_MODEL_ARN (required by an active CUSTOM config)")
    if not QUESTIONS_FILE.exists():
        missing.append(f"{QUESTIONS_FILE.name} (copy questions.example.json and fill ~20)")
    if _version_tuple(botocore.__version__) < MIN_BOTOCORE_VERSION:
        missing.append(
            f"botocore>={'.'.join(map(str, MIN_BOTOCORE_VERSION))} "
            f"(found {botocore.__version__})"
        )
    if not hasattr(runtime, "agentic_retrieve_stream"):
        missing.append(
            "agentic_retrieve_stream SDK method "
            "(install current boto3/botocore; AWS CLI is not enough for this streaming op)"
        )
    if missing:
        sys.exit("Fill these from docs/STEP0_CONSOLE_GATE.md first:\n  - " + "\n  - ".join(missing))


# Parses package versions conservatively so the spike fails before making a live call with an
# SDK that cannot know about AgenticRetrieveStream.
def _version_tuple(version: str) -> tuple[int, int, int]:
    """Convert a dotted semantic version to a comparable 3-tuple."""
    parts = []
    for raw in version.split(".")[:3]:
        digits = "".join(ch for ch in raw if ch.isdigit())
        parts.append(int(digits or "0"))
    return tuple((parts + [0, 0, 0])[:3])


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "run"
    if cmd == "run":
        run()
    elif cmd == "summarise":
        summarise()
    else:
        sys.exit(__doc__)
