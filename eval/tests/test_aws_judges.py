"""D-153, D-155 (ticket 73): the AgentCore judge input, built from 1 golden-set case and its live answer.

AgentCore Evaluations reads OpenTelemetry spans under an `opentelemetry.instrumentation.` scope with
`gen_ai.operation.name` and `session.id`
(https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/supported-frameworks-generic.html).
"""

import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from aws_judges import REFUSAL_TEXT, SCOPE_NAME, agentcore_spans, reference_answer  # noqa: E402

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

    def test_a_refusal_gets_the_refusal_text_and_no_passages(self):
        spans = agentcore_spans(REFUSE_CASE, REFUSED_OBS, session_id="golden-r1-0001", start_ns=1_000_000_000)
        agent = next(s for s in spans if s["attributes"]["gen_ai.operation.name"] == "invoke_agent")
        tool = next(s for s in spans if s["attributes"]["gen_ai.operation.name"] == "execute_tool")
        self.assertEqual(agent["attributes"]["gen_ai.task.output"], REFUSAL_TEXT)
        self.assertEqual(tool["attributes"]["gen_ai.tool.call.result"], "No passages found.")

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
