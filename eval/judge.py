"""LLM-as-judge scorer for answer faithfulness and relevance (ADR-0002 judge layer, D-83).

The judge is a function `model(prompt) -> text`, so the scoring logic is tested with a fake model
and no AWS. `bedrock_judge_model` builds the real one: Bedrock Converse on a model ARN taken from
configuration (`--judge-model-arn` / `EVAL_JUDGE_MODEL_ARN`), which must be an `eu.` inference
profile (AGENTS.md rules 1 and 2). No model ID is written here.

- faithfulness: the share of the answer's claims that the cited sources support (0-1).
- relevance: how fully the answer addresses the question (0-1).

A verdict the judge did not give is an error, never a 0: a 0 would record "unfaithful" for an
answer nobody judged. The judge is not calibrated against human labels yet; until it is, its
numbers are reported and gate only where the owner sets a `judge` bar (ticket 13).
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Callable, Sequence

Model = Callable[[str], str]

PROMPT = """You are grading one answer from an internal question-answering system.

Question:
{question}

Answer:
{answer}

Sources the answer cited:
{sources}

Score two things, each a number from 0 to 1:
- faithfulness: the share of the answer's claims that the sources above support. Claims with no
  support in the sources lower the score, even if they are true.
- relevance: how fully the answer addresses the question.

Reply with only a JSON object: {{"faithfulness": <0-1>, "relevance": <0-1>, "reason": "<one sentence>"}}"""

_EU_PROFILE = re.compile(r"^arn:aws:bedrock:eu-[a-z0-9-]+:\d{12}:inference-profile/eu\.[^/]+$")


class JudgeError(Exception):
    """The judge gave no usable verdict."""


@dataclass(frozen=True)
class JudgeScore:
    faithfulness: float
    relevance: float
    reason: str


def judge_answer(model: Model, question: str, answer: str, sources: Sequence[str]) -> JudgeScore:
    listed = "\n".join(f"[{i + 1}] {s}" for i, s in enumerate(sources)) or "(no sources)"
    reply = model(PROMPT.format(question=question, answer=answer, sources=listed))
    return _parse(reply)


def _parse(reply: str) -> JudgeScore:
    start, end = reply.find("{"), reply.rfind("}")
    if start < 0 or end < start:
        raise JudgeError(f"no JSON verdict in the judge reply: {reply[:200]!r}")
    try:
        verdict = json.loads(reply[start : end + 1])
    except json.JSONDecodeError as e:
        raise JudgeError(f"unreadable judge verdict: {e}") from e
    scores = []
    for key in ("faithfulness", "relevance"):
        value = verdict.get(key)
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 1:
            raise JudgeError(f"judge verdict {key}={value!r} is not a number from 0 to 1")
        scores.append(float(value))
    return JudgeScore(faithfulness=scores[0], relevance=scores[1], reason=str(verdict.get("reason", "")))


def require_eu_profile(model_arn: str) -> str:
    """The judge model must be an `eu.` inference profile in an EU Region."""
    if not _EU_PROFILE.match(model_arn):
        raise ValueError(
            f"the judge model must be an eu. inference profile ARN in an EU Region, got {model_arn!r}"
        )
    return model_arn


def bedrock_judge_model(model_arn: str, region: str = "eu-west-1") -> Model:
    """A Bedrock Converse judge. Temperature 0 so a re-run judges the same answer the same way."""
    require_eu_profile(model_arn)
    import boto3  # lazy: unit tests and the offline gate need no AWS SDK

    client = boto3.client("bedrock-runtime", region_name=region)

    def call(prompt: str) -> str:
        resp = client.converse(
            modelId=model_arn,
            messages=[{"role": "user", "content": [{"text": prompt}]}],
            inferenceConfig={"temperature": 0, "maxTokens": 300},
        )
        return "".join(part.get("text", "") for part in resp["output"]["message"]["content"])

    return call
