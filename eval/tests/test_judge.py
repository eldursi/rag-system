"""Unit tests for the LLM-as-judge scorer - a fake model, zero AWS."""
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from judge import JudgeError, JudgeScore, bedrock_judge_model, judge_answer, require_eu_profile  # noqa: E402

EU_PROFILE = "arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.provider.judge-model-v1:0"


class FakeModel:
    """Records the prompt and returns a scripted reply instead of calling Bedrock."""

    def __init__(self, reply: str) -> None:
        self.reply = reply
        self.prompts: list[str] = []

    def __call__(self, prompt: str) -> str:
        self.prompts.append(prompt)
        return self.reply


class JudgeAnswer(unittest.TestCase):
    def test_scores_faithfulness_and_relevance_from_the_model_verdict(self):
        model = FakeModel('{"faithfulness": 0.75, "relevance": 1, "reason": "one claim unsupported"}')
        score = judge_answer(model, "how long are logs kept?", "90 days.", ["Logs are retained for 90 days."])
        self.assertEqual(score, JudgeScore(faithfulness=0.75, relevance=1.0, reason="one claim unsupported"))

    def test_the_prompt_carries_the_question_the_answer_and_every_source(self):
        model = FakeModel('{"faithfulness": 1, "relevance": 1, "reason": ""}')
        judge_answer(model, "the question", "the answer", ["source one", "source two"])
        prompt = model.prompts[0]
        for text in ("the question", "the answer", "source one", "source two"):
            self.assertIn(text, prompt)

    def test_accepts_a_verdict_wrapped_in_prose_or_a_code_fence(self):
        model = FakeModel('Here is my verdict:\n```json\n{"faithfulness": 0.5, "relevance": 0.25, "reason": "x"}\n```')
        score = judge_answer(model, "q", "a", ["s"])
        self.assertEqual((score.faithfulness, score.relevance), (0.5, 0.25))

    def test_an_unreadable_verdict_is_an_error_not_a_zero(self):
        # A zero would read as "the answer is unfaithful" when the judge never said so.
        with self.assertRaises(JudgeError):
            judge_answer(FakeModel("I cannot judge this."), "q", "a", ["s"])

    def test_a_score_outside_zero_to_one_is_an_error(self):
        with self.assertRaises(JudgeError):
            judge_answer(FakeModel('{"faithfulness": 5, "relevance": 1, "reason": ""}'), "q", "a", ["s"])

    def test_a_missing_score_is_an_error(self):
        with self.assertRaises(JudgeError):
            judge_answer(FakeModel('{"faithfulness": 1, "reason": ""}'), "q", "a", ["s"])

    def test_an_answer_with_no_sources_is_still_judged_and_the_prompt_says_so(self):
        model = FakeModel('{"faithfulness": 0, "relevance": 1, "reason": "nothing to rest on"}')
        score = judge_answer(model, "q", "a", [])
        self.assertEqual(score.faithfulness, 0.0)
        self.assertIn("(no sources)", model.prompts[0])


class JudgeModelConfiguration(unittest.TestCase):
    def test_an_eu_inference_profile_is_accepted(self):
        self.assertEqual(require_eu_profile(EU_PROFILE), EU_PROFILE)

    def test_a_non_eu_profile_is_refused(self):
        with self.assertRaises(ValueError):
            require_eu_profile(EU_PROFILE.replace("/eu.", "/us."))

    def test_a_bare_foundation_model_arn_is_refused(self):
        with self.assertRaises(ValueError):
            require_eu_profile("arn:aws:bedrock:eu-west-1::foundation-model/provider.judge-model-v1:0")

    def test_the_bedrock_model_refuses_a_non_eu_profile_before_any_aws_client_exists(self):
        with self.assertRaises(ValueError):
            bedrock_judge_model(EU_PROFILE.replace("/eu.", "/global."))


if __name__ == "__main__":
    unittest.main()
