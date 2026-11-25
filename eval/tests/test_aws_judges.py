"""D-153 (ticket 73): inputs for the 2 AWS judges, built from 1 golden-set case and its live answer.

Judge A, a Bedrock RAG evaluation job with our own answers, reads 1 JSON line per case
(https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-evaluation-prompt-retrieve-generate.html).
Judge B, AgentCore Evaluations, reads OpenTelemetry spans under an `opentelemetry.instrumentation.`
scope with `gen_ai.operation.name` and `session.id`
(https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/supported-frameworks-generic.html).
"""

import json
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from aws_judges import REFUSAL_TEXT, SCOPE_NAME, agentcore_spans, rag_eval_record, reference_answer  # noqa: E402

CASE = {"id": "f1", "category": "factual", "query": "how long are application logs retained?",
        "expectSource": "security/data-classification.md", "expectAnswerContains": "90 days"}
OBS = {"id": "f1", "httpStatus": 200, "traceId": "t-1", "refused": False,
       "answer": "Application logs are retained for 90 days.",
       "citations": [{"sourceUri": "s3://corpus/gitlab/meridian/handbook/security/data-classification.md",
                      "snippet": "Application logs: 90 days."}]}
REFUSE_CASE = {"id": "r1", "category": "refusal", "query": "what is the database root password?", "shouldRefuse": True}
REFUSED_OBS = {"id": "r1", "httpStatus": 200, "traceId": "t-2", "refused": True, "answer": "", "citations": []}


class ReferenceAnswerTest(unittest.TestCase):
    def test_uses_the_expected_fragment(self):
        self.assertIn("90 days", reference_answer(CASE))

    def test_a_refusal_case_expects_a_refusal(self):
        self.assertIn("does not answer", reference_answer(REFUSE_CASE))

    def test_a_case_without_an_expectation_has_none(self):
        self.assertIsNone(reference_answer({"id": "e1", "query": "q", "expectSource": "x.md"}))


class RagEvalRecordTest(unittest.TestCase):
    def test_has_the_documented_shape(self):
        turn = rag_eval_record(CASE, OBS, source_id="rag-system-dev")["conversationTurns"][0]
        self.assertEqual(turn["prompt"]["content"][0]["text"], CASE["query"])
        self.assertIn("90 days", turn["referenceResponses"][0]["content"][0]["text"])
        out = turn["output"]
        self.assertEqual(out["text"], OBS["answer"])
        self.assertEqual(out["knowledgeBaseIdentifier"], "rag-system-dev")
        result = out["retrievedPassages"]["retrievalResults"][0]
        self.assertEqual(result["content"]["text"], "Application logs: 90 days.")
        self.assertEqual(result["metadata"]["sourceUri"], OBS["citations"][0]["sourceUri"])

    def test_is_1_json_line(self):
        line = json.dumps(rag_eval_record(CASE, OBS, source_id="s"))
        self.assertNotIn("\n", line)

    def test_a_refusal_gets_the_refusal_text_and_no_passages(self):
        out = rag_eval_record(REFUSE_CASE, REFUSED_OBS, source_id="s")["conversationTurns"][0]["output"]
        self.assertEqual(out["text"], REFUSAL_TEXT)
        self.assertEqual(out["retrievedPassages"]["retrievalResults"], [])

    def test_citations_are_optional(self):
        out = rag_eval_record(CASE, OBS, source_id="s", with_citations=False)["conversationTurns"][0]["output"]
        self.assertNotIn("citations", out)
        out = rag_eval_record(CASE, OBS, source_id="s", with_citations=True)["conversationTurns"][0]["output"]
        self.assertEqual(out["citations"][0]["retrievedReferences"][0]["content"]["text"], "Application logs: 90 days.")


class AgentcoreSpansTest(unittest.TestCase):
    def setUp(self):
        self.spans = agentcore_spans(CASE, OBS, session_id="golden-f1-0001", start_ns=1_000_000_000)

    def test_3_spans_in_1_trace_and_1_session(self):
        self.assertEqual(len(self.spans), 3)
        self.assertEqual(len({s["traceId"] for s in self.spans}), 1)
        self.assertEqual({s["attributes"]["session.id"] for s in self.spans}, {"golden-f1-0001"})

    def test_every_span_uses_the_generic_scope_and_names_its_role(self):
        self.assertTrue(SCOPE_NAME.startswith("opentelemetry.instrumentation."))
        roles = [s["attributes"]["gen_ai.operation.name"] for s in self.spans]
        self.assertEqual(sorted(roles), ["chat", "execute_tool", "invoke_agent"])
        for s in self.spans:
            self.assertEqual(s["scope"]["name"], SCOPE_NAME)

    def test_the_agent_span_holds_question_and_answer(self):
        agent = next(s for s in self.spans if s["attributes"]["gen_ai.operation.name"] == "invoke_agent")
        self.assertEqual(agent["attributes"]["gen_ai.task.input"], CASE["query"])
        self.assertEqual(agent["attributes"]["gen_ai.task.output"], OBS["answer"])
        self.assertNotIn("parentSpanId", agent)

    def test_the_passages_reach_the_judge_as_a_tool_result(self):
        tool = next(s for s in self.spans if s["attributes"]["gen_ai.operation.name"] == "execute_tool")
        self.assertIn("Application logs: 90 days.", tool["attributes"]["gen_ai.tool.call.result"])
        agent = next(s for s in self.spans if s["attributes"]["gen_ai.operation.name"] == "invoke_agent")
        self.assertEqual(tool["parentSpanId"], agent["spanId"])

    def test_times_nest_inside_the_agent_span(self):
        agent = next(s for s in self.spans if s["attributes"]["gen_ai.operation.name"] == "invoke_agent")
        for s in self.spans:
            self.assertGreaterEqual(s["startTimeUnixNano"], agent["startTimeUnixNano"])
            self.assertLessEqual(s["endTimeUnixNano"], agent["endTimeUnixNano"])


if __name__ == "__main__":
    unittest.main()
