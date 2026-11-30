"""Answer-quality judge: the AgentCore Evaluations built-in judges (D-155, ticket 73).

For each answered case, `Evaluate` runs 4 built-in judges, 1 per call, on the 3 spans that
`aws_judges.agentcore_spans` builds from the question, the cited passages and the answer:

- `Builtin.Faithfulness` gates the case: a score of `FAITHFULNESS_FAILS_AT` (0.75) or lower fails it.
- `Builtin.Correctness` (with the expected answer as a reference input) and `Builtin.ResponseRelevance`
  are reported per case and as per-category means. They gate only where `pass_marks.json` has a `judge` pass mark.
- `Builtin.Refusal` is reported only. It labels answered cases only, because `scoring.score_run` sends
  no refusal case to the judges (D-155). The exact `refused` check in `scoring.py` is the refusal gate.

`Evaluate` takes the evaluator id, never an ARN, and 1 evaluator per call:
https://docs.aws.amazon.com/bedrock-agentcore/latest/APIReference/API_Evaluate.html (read 2026-11-25).
The client is injected, so the tests use a fake and no AWS. A verdict the service did not give is a
`JudgeError`, never a 0: a 0 would record "unfaithful" for an answer nobody judged.
"""
from __future__ import annotations

import time
import uuid
from dataclasses import dataclass
from typing import Any, Callable, Mapping

from aws_judges import agentcore_spans, reference_answer

FAITHFULNESS = "Builtin.Faithfulness"
CORRECTNESS = "Builtin.Correctness"
RELEVANCE = "Builtin.ResponseRelevance"
REFUSAL = "Builtin.Refusal"

# case, observation -> verdict. `observation` is the case's entry in the observations file.
Judge = Callable[[Mapping[str, Any], Mapping[str, Any]], "JudgeScore"]


class JudgeError(Exception):
    """The judge gave no usable verdict."""


@dataclass(frozen=True)
class JudgeScore:
    faithfulness: float
    correctness: float | None = None  # None when the case states no expected answer
    relevance: float | None = None
    refusal: str | None = None  # the Refusal label, for information only
    reason: str = ""  # the Faithfulness explanation


def _evaluate(client: Any, evaluator: str, spans: list[dict[str, Any]], reference: dict[str, Any] | None = None):
    request: dict[str, Any] = {"evaluatorId": evaluator, "evaluationInput": {"sessionSpans": spans}}
    if reference is not None:
        request["evaluationReferenceInputs"] = [reference]
    try:
        results = client.evaluate(**request).get("evaluationResults") or []
    except Exception as e:  # noqa: BLE001 - any client failure is "no verdict", never a score
        raise JudgeError(f"{evaluator}: {e}") from e
    result = results[0] if results else {}
    value = result.get("value")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise JudgeError(f"{evaluator}: no score ({result.get('errorMessage') or 'empty result'})")
    return result


def agentcore_judge(client: Any) -> Judge:
    """A judge over a `bedrock-agentcore` client (or a fake with the same `evaluate` method)."""

    def judge(case: Mapping[str, Any], observation: Mapping[str, Any]) -> JudgeScore:
        session_id = f"eval-{case['id']}-{uuid.uuid4().hex}"  # 33+ characters, like an AgentCore session id
        spans = agentcore_spans(case, observation, session_id=session_id, start_ns=time.time_ns())
        faithfulness = _evaluate(client, FAITHFULNESS, spans)
        correctness = None
        expected = reference_answer(case)
        if expected:
            reference = {
                "context": {"spanContext": {"sessionId": session_id, "traceId": spans[0]["traceId"]}},
                "expectedResponse": {"text": expected},
            }
            correctness = float(_evaluate(client, CORRECTNESS, spans, reference)["value"])
        relevance = _evaluate(client, RELEVANCE, spans)
        refusal = _evaluate(client, REFUSAL, spans)
        return JudgeScore(
            faithfulness=float(faithfulness["value"]),
            correctness=correctness,
            relevance=float(relevance["value"]),
            refusal=refusal.get("label"),
            reason=str(faithfulness.get("explanation") or ""),
        )

    return judge


def bedrock_agentcore_judge(region: str = "eu-west-1") -> Judge:
    """The real judge. boto3 is imported here, so the offline gate and the tests need no AWS SDK."""
    import boto3

    return agentcore_judge(boto3.client("bedrock-agentcore", region_name=region))
