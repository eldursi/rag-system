"""Input for the AgentCore judges (D-153, D-155, ticket 73). Pure functions: no AWS here.

3 OpenTelemetry spans per case: the agent turn (question and answer), the search as a tool call
(the passages, so the judge can check the answer against them), and the model call. Scope and
attributes follow "Generic framework support":
https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/supported-frameworks-generic.html
Our pipeline is not an agent; AWS shows no example of hand-built spans, but the fault test (A1) proved
that `Evaluate` scores them. `builtin_judges.py` sends them.
"""

from __future__ import annotations

import hashlib
import json
from typing import Any, Mapping

SCOPE_NAME = "opentelemetry.instrumentation.rag_system"
# What our API returns as a refusal has no text; the judges need one.
REFUSAL_TEXT = "I cannot answer this from the documentation."
TOOL_NAME = "search_documentation"


def reference_answer(case: Mapping[str, Any]) -> str | None:
    """The expected answer of a golden-set case, or None when the case states none."""
    if case.get("shouldRefuse"):
        return "The documentation does not answer this question, so the assistant should refuse."
    fragment = case.get("expectAnswerContains")
    return f"The answer states: {fragment}." if fragment else None


def _answer_text(obs: Mapping[str, Any]) -> str:
    return obs.get("answer") or (REFUSAL_TEXT if obs.get("refused") else "")


def _passages(obs: Mapping[str, Any]) -> list[dict[str, Any]]:
    return [c for c in obs.get("citations") or [] if c.get("snippet")]


def _hex_id(seed: str, length: int) -> str:
    return hashlib.sha256(seed.encode()).hexdigest()[:length]


def agentcore_spans(case: Mapping[str, Any], obs: Mapping[str, Any], *, session_id: str,
                    start_ns: int) -> list[dict[str, Any]]:
    """3 spans in 1 trace: agent turn, search (tool call) and model call."""
    trace_id = _hex_id(f"{session_id}/{case['id']}", 32)
    agent_id, tool_id, chat_id = (_hex_id(f"{trace_id}/{n}", 16) for n in ("agent", "tool", "chat"))
    question, answer = case["query"], _answer_text(obs)
    passages = "\n\n".join(f"[{i + 1}] {c['snippet']}" for i, c in enumerate(_passages(obs))) or "No passages found."

    def span(span_id: str, name: str, start: int, end: int, attributes: dict[str, Any],
             parent: str | None) -> dict[str, Any]:
        s: dict[str, Any] = {
            "traceId": trace_id, "spanId": span_id, "name": name, "kind": "INTERNAL",
            "startTimeUnixNano": start, "endTimeUnixNano": end,
            "scope": {"name": SCOPE_NAME, "version": "1"},
            "resource": {"attributes": {"service.name": "rag-system"}},
            "attributes": {"session.id": session_id, **attributes},
            "status": {"code": "OK"},
        }
        if parent:
            s["parentSpanId"] = parent
        return s

    second = 1_000_000_000
    return [
        span(agent_id, "invoke_agent rag-system", start_ns, start_ns + 6 * second, {
            "gen_ai.operation.name": "invoke_agent",
            "gen_ai.task.input": question,
            "gen_ai.task.output": answer,
        }, None),
        span(tool_id, f"execute_tool {TOOL_NAME}", start_ns + second // 10, start_ns + second, {
            "gen_ai.operation.name": "execute_tool",
            "gen_ai.tool.name": TOOL_NAME,
            "gen_ai.tool.call.arguments": json.dumps({"query": question}),
            "gen_ai.tool.call.result": passages,
        }, agent_id),
        span(chat_id, "chat", start_ns + second, start_ns + 5 * second, {
            "gen_ai.operation.name": "chat",
            "gen_ai.input.messages": json.dumps([
                {"role": "user", "content": f"Question: {question}\n\nPassages:\n{passages}"}]),
            "gen_ai.output.messages": json.dumps([{"role": "assistant", "content": answer}]),
        }, agent_id),
    ]
