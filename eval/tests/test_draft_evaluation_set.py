"""D-172 (ticket 79): the evaluation set drafting assistant. A fake Converse client, zero AWS.

The model drafts candidates, a second call critiques each one, and the owner approves. The script
never writes the reviewed draft or `evaluation_set.json`, and it calls only an `eu.` inference profile.
"""
import contextlib
import io
import json
import pathlib
import random
import sys
import tempfile
import unittest
import unittest.mock

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import draft_evaluation_set as d  # noqa: E402

REPO = pathlib.Path(__file__).resolve().parents[2]
SAMPLE = REPO / "sample-corpus"
EU_ARN = "arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.anthropic.small-model-v1:0"
KEEP = '{"verdict": "keep", "reason": "answerable, 1 answer"}'


def reply(text, inp=100, out=20):
    return {"output": {"message": {"role": "assistant", "content": [{"text": text}]}},
            "usage": {"inputTokens": inp, "outputTokens": out, "totalTokens": inp + out}, "stopReason": "end_turn"}


class FakeClient:
    """Answers like `bedrock-runtime` `converse`. `drafts` maps a page path to its draft reply text,
    `pair` is the reply to every pair prompt, and `critiques` maps a query to its critique reply
    (default: keep)."""

    def __init__(self, drafts, pair="", critiques=None):
        self.drafts, self.pair, self.critiques, self.calls = drafts, pair, critiques or {}, []

    def converse(self, **kwargs):
        self.calls.append(kwargs)
        prompt = kwargs["messages"][0]["content"][0]["text"]
        if kwargs["system"][0]["text"] == d.CRITIC_SYSTEM:
            return reply(next((r for q, r in self.critiques.items() if f"question: {q}\n" in prompt), KEEP))
        if "BOTH" in prompt:
            return reply(self.pair)
        return reply(next(r for path, r in self.drafts.items() if f'path="{path}"' in prompt))


def write_corpus(root: pathlib.Path):
    (root / "services").mkdir(parents=True)
    (root / "README.md").write_text("# About this corpus\nA sample corpus for tests.\n")
    (root / "services" / "alpha.md").write_text(
        "---\ntitle: alpha\nidentifiers: route:/api/alpha\n---\n# alpha\nOwner: Team Red. Tokens last 15 minutes.\n")
    (root / "services" / "beta.md").write_text("# beta\nOwner: Team Blue. Logs are kept 90 days.\n")
    (root / "services" / "old.md").write_text("---\ntitle: old\nstatus: deprecated\n---\n# old\nGone.\n")
    (root / "services" / "beta.md.metadata.json").write_text(json.dumps({"metadataAttributes": {
        "identifiers": {"value": {"stringListValue": ["feature-flag#beta_flag"], "type": "STRING_LIST"}}}}))


CONFLUENCE_URL = "https://example.atlassian.net/wiki/spaces/ENG/pages/98004/Auth+token+lifetimes"


def write_html_page(root: pathlib.Path, *, deprecated=False, name="98004"):
    """A Confluence page as the exporter stores it in the Corpus bucket: rendered HTML plus a metadata file."""
    (root / "confluence" / "ENG").mkdir(parents=True, exist_ok=True)
    page = root / "confluence" / "ENG" / f"{name}.html"
    page.write_text('<div class="conf-macro"><table><tr><th><p>Owner</p></th><td><p>Team Identity</p></td></tr>'
                    "</table><style>p { color: red; }</style><p>Refresh tokens last <strong>30 days</strong>.</p>"
                    "<script>var x = 1;</script></div>")
    (root / "confluence" / "ENG" / f"{name}.html.metadata.json").write_text(json.dumps({"metadataAttributes": {
        "deprecated": {"value": {"booleanValue": deprecated, "type": "BOOLEAN"}},
        "url": {"value": {"stringValue": CONFLUENCE_URL.replace("98004", name), "type": "STRING"}}}}))


def cand(kind, query, answer, rationale="tests 1 fact"):
    return {"kind": kind, "query": query, "expectAnswerContains": answer, "rationale": rationale}


class ModelArnGuard(unittest.TestCase):
    def test_accepts_an_eu_inference_profile_arn_or_id(self):
        self.assertEqual(d.check_model_arn(EU_ARN), EU_ARN)
        self.assertEqual(d.check_model_arn("eu.anthropic.small-model-v1:0"), "eu.anthropic.small-model-v1:0")

    def test_refuses_anything_that_is_not_an_eu_inference_profile(self):
        for bad in (None, "", "  ",
                    "arn:aws:bedrock:eu-west-1:111122223333:inference-profile/us.anthropic.small-model-v1:0",
                    "arn:aws:bedrock:eu-west-1:111122223333:inference-profile/global.anthropic.small-model-v1:0",
                    "apac.anthropic.small-model-v1:0",
                    "arn:aws:bedrock:eu-west-1::foundation-model/anthropic.small-model-v1:0",
                    "arn:aws:bedrock:eu-west-1:111122223333:application-inference-profile/abc123",
                    "anthropic.small-model-v1:0"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                d.check_model_arn(bad)


class OutputPathGuard(unittest.TestCase):
    def test_refuses_the_reviewed_draft_and_the_evaluation_set(self):
        for bad in (REPO / "eval" / "evaluation_set.json",
                    REPO / ".scratch" / "architecture-review-2026-11" / "golden-set-draft.md",
                    pathlib.Path("elsewhere/evaluation_set.json"), pathlib.Path("golden-set-draft.md")):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                d.check_out_path(bad)

    def test_accepts_the_candidates_file(self):
        self.assertEqual(d.check_out_path(d.DEFAULT_OUT), d.DEFAULT_OUT)
        self.assertEqual(d.DEFAULT_OUT.name, "evaluation-set-candidates.md")


class LoadPages(unittest.TestCase):
    def test_reads_content_pages_with_paths_relative_to_the_corpus_root(self):
        pages = {p.path: p for p in d.load_pages(SAMPLE)}
        self.assertIn("services/checkout-api.md", pages)
        self.assertNotIn("README.md", pages)  # describes the sample corpus, not employee knowledge
        self.assertNotIn("runbooks/incident-response-legacy.md", pages)  # deprecated: retrieval hides it
        self.assertFalse(any(p.endswith(".json") for p in pages))
        self.assertEqual(len(pages), 9)

    def test_identifiers_come_from_the_metadata_file_or_the_front_matter(self):
        with tempfile.TemporaryDirectory() as tmp:
            write_corpus(pathlib.Path(tmp))
            pages = {p.path: p for p in d.load_pages(pathlib.Path(tmp))}
        self.assertEqual(sorted(pages), ["services/alpha.md", "services/beta.md"])
        self.assertEqual(pages["services/alpha.md"].identifiers, ("/api/alpha (route)",))
        self.assertEqual(pages["services/beta.md"].identifiers, ("beta_flag (feature-flag)",))
        checkout = next(p for p in d.load_pages(SAMPLE) if p.path == "services/checkout-api.md")
        self.assertIn("new_checkout_v2 (feature-flag)", checkout.identifiers)


    def test_reads_an_html_page_as_text_under_its_confluence_path(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            write_html_page(root)
            write_html_page(root, deprecated=True, name="98009")
            pages = d.load_pages(root)
        self.assertEqual([p.path for p in pages], ["spaces/ENG/pages/98004/Auth+token+lifetimes"])
        text = pages[0].text
        for part in ("Owner", "Team Identity", "Refresh tokens last 30 days."):
            self.assertIn(part, text)
        for markup in ("<", ">", "conf-macro", "color: red", "var x"):
            self.assertNotIn(markup, text)

    def test_a_gitlab_page_in_a_corpus_bucket_copy_takes_its_path_from_its_url(self):
        # The bucket key has the prefix, group and project; the cited link is the blob URL (D-163).
        with tempfile.TemporaryDirectory() as tmp:
            page = pathlib.Path(tmp) / "gitlab" / "acme" / "handbook" / "runbooks" / "deploy.md"
            page.parent.mkdir(parents=True)
            page.write_text("# deploy\nRollback takes 10 minutes.\n")
            page.with_name("deploy.md.metadata.json").write_text(json.dumps({"metadataAttributes": {"url": {"value": {
                "stringValue": "https://gitlab.example.com/acme/handbook/-/blob/main/runbooks/deploy.md",
                "type": "STRING"}}}}))
            self.assertEqual([p.path for p in d.load_pages(pathlib.Path(tmp))], ["runbooks/deploy.md"])

    def test_reads_the_sample_confluence_pages(self):
        pages = {p.path: p for p in d.load_pages(REPO / "sample-confluence" / "corpus")}
        self.assertIn("spaces/ENG/pages/98004/Auth+token+lifetimes", pages)
        self.assertIn("30 days", pages["spaces/ENG/pages/98004/Auth+token+lifetimes"].text)


class Sampling(unittest.TestCase):
    PAGES = [d.Page(f"p{i}.md", f"text {i}", ()) for i in range(6)]

    def test_the_same_seed_gives_the_same_pages_and_pairs(self):
        first = d.sample(self.PAGES, pages_cap=4, pairs=3, rng=random.Random(7))
        self.assertEqual(first, d.sample(self.PAGES, pages_cap=4, pairs=3, rng=random.Random(7)))
        pages, pairs = first
        self.assertEqual(len(pages), 4)
        self.assertEqual(len(pairs), 3)
        for a, b in pairs:
            self.assertNotEqual(a.path, b.path)
            self.assertIn(a, pages)
            self.assertIn(b, pages)

    def test_pairs_are_capped_by_the_distinct_pairs_that_exist(self):
        pages, pairs = d.sample(self.PAGES[:2], pages_cap=None, pairs=5, rng=random.Random(1))
        self.assertEqual((len(pages), len(pairs)), (2, 1))


class Prompts(unittest.TestCase):
    PAGE = d.Page("services/alpha.md", "Owner: Team Red.", ("/api/alpha (route)",))

    def test_the_system_prompt_asks_for_employee_phrasing_no_copying_and_json_only(self):
        for phrase in ("employee", "Never copy", "JSON only", "expectAnswerContains"):
            self.assertIn(phrase, d.DRAFT_SYSTEM)

    def test_a_page_prompt_carries_the_path_text_and_asks_for_an_identifier_case_only_when_one_exists(self):
        prompt = d.page_prompt(self.PAGE)
        for part in ('path="services/alpha.md"', "Owner: Team Red.", "/api/alpha (route)", '"factual"',
                     '"exact-identifier"'):
            self.assertIn(part, prompt)
        plain = d.page_prompt(d.Page("services/beta.md", "Owner: Team Blue.", ()))
        self.assertIn('"factual"', plain)
        self.assertNotIn('"exact-identifier"', plain)

    def test_a_pair_prompt_needs_both_pages(self):
        prompt = d.pair_prompt(self.PAGE, d.Page("services/beta.md", "Owner: Team Blue.", ()))
        for part in ('path="services/alpha.md"', 'path="services/beta.md"', "BOTH", '"comparison"', '"multi-part"'):
            self.assertIn(part, prompt)

    def test_a_critique_prompt_names_the_3_checks_and_the_candidate(self):
        c = d.Candidate("factual", "factual", "who owns alpha?", ("services/alpha.md",), "Team Red", "owner")
        prompt = d.critique_prompt(c, [self.PAGE])
        for part in ("question: who owns alpha?\n", "Team Red", 'path="services/alpha.md"', "answerable",
                     "1 clear answer", "not trivial", '"keep"', '"drop"'):
            self.assertIn(part, prompt)


class ParseReply(unittest.TestCase):
    def test_accepts_bare_json_and_json_in_a_fence(self):
        self.assertEqual(d.parse_reply('{"a": 1}'), {"a": 1})
        self.assertEqual(d.parse_reply('  ```json\n{"a": 1}\n```  '), {"a": 1})
        self.assertEqual(d.parse_reply('```\n{"a": 1}\n```'), {"a": 1})

    def test_rejects_malformed_or_wrapped_replies(self):
        for bad in ("", "Sure! Here it is:", 'Here: {"a": 1}', '{"a": 1} hope this helps', '{"a": 1',
                    "```json\n{\"a\": 1}", "[1, 2]", "null", '"text"', "```json\nnot json\n```"):
            with self.subTest(bad=bad):
                self.assertIsNone(d.parse_reply(bad))


class EndToEnd(unittest.TestCase):
    def run_main(self, client, *extra, env_arn=EU_ARN):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = pathlib.Path(tmp.name)
        write_corpus(root / "corpus")
        out = root / "candidates.md"
        env = {} if env_arn is None else {d.MODEL_ENV: env_arn}
        stdout = io.StringIO()
        with unittest.mock.patch.dict("os.environ", env, clear=True), contextlib.redirect_stdout(stdout), \
                contextlib.redirect_stderr(io.StringIO()):
            code = d.main(["--corpus", str(root / "corpus"), "--out", str(out), "--pairs", "1", "--seed", "3",
                           *extra], client=client)
        return code, (out.read_text() if out.exists() else None), stdout.getvalue()

    def test_writes_the_candidates_file_with_keeps_first_and_drops_last(self):
        client = FakeClient(
            {"services/alpha.md": json.dumps({"candidates": [
                cand("factual", "how long do alpha tokens last?", "15 minutes"),
                cand("exact-identifier", "what serves /api/alpha?", "Team Red")]}),
             "services/beta.md": "```json\n" + json.dumps({"candidates": [
                 cand("factual", "how long do we keep beta logs?", "90 days"),
                 cand("exact-identifier", "what is beta_flag for?", "a phrase that is not on the page")]}) + "\n```"},
            pair=json.dumps(cand("comparison", "who owns alpha and who owns beta?", "Team Blue", "needs both")),
            critiques={"how long do we keep beta logs?": '{"verdict": "drop", "reason": "trivial: copies the heading"}'})
        code, text, stdout = self.run_main(client)
        self.assertEqual(code, 0)
        self.assertEqual(text.splitlines()[2], "Status: draft, not approved")
        self.assertIn("model profile `eu.anthropic.small-model-v1:0`", text)
        self.assertNotIn("111122223333", text)  # the account id stays out of the file
        self.assertIn("| id | category | query | expectSource | expectAnswerContains | rationale | verdict | critique |",
                      text)
        rows = [line for line in text.splitlines() if line.startswith("| c")]
        self.assertEqual([row.split("|")[1].strip() for row in rows],
                         ["cf1", "ce1", "cm1 (comparison)", "cf2", "ce2"])
        self.assertEqual([row.split("|")[7].strip() for row in rows], ["keep", "keep", "keep", "drop", "drop"])
        self.assertIn("| cm1 (comparison) | multi-hop | who owns alpha and who owns beta? | "
                      "services/alpha.md; services/beta.md | Team Blue | needs both | keep |", text)
        self.assertIn("trivial: copies the heading", rows[3])
        self.assertIn("answer text not found in the cited page", rows[4])
        # 2 page drafts + 1 pair draft + 4 critiques: ce2 fails the literal check, so it gets no critique call.
        self.assertEqual(len(client.calls), 7)
        self.assertIn("input tokens: 700, output tokens: 140", stdout)
        for call in client.calls:
            self.assertEqual(call["modelId"], EU_ARN)
            self.assertIn("maxTokens", call["inferenceConfig"])

    def test_drafts_from_an_html_page_with_its_text_not_its_markup(self):
        path = "spaces/ENG/pages/98004/Auth+token+lifetimes"
        client = FakeClient({path: json.dumps({"candidates": [cand("factual", "how long is a refresh token good for?",
                                                                     "30 days")]})})
        with tempfile.TemporaryDirectory() as tmp, unittest.mock.patch.dict("os.environ", {d.MODEL_ENV: EU_ARN}), \
                contextlib.redirect_stdout(io.StringIO()):
            root = pathlib.Path(tmp)
            write_html_page(root / "corpus")
            out = root / "candidates.md"
            code = d.main(["--corpus", str(root / "corpus"), "--out", str(out), "--pairs", "0"], client=client)
            text = out.read_text()
        self.assertEqual(code, 0)
        self.assertEqual(len(client.calls), 2)  # 1 draft, 1 critique: "30 days" is in the page text
        self.assertNotIn("<td>", client.calls[0]["messages"][0]["content"][0]["text"])
        self.assertIn(f"| cf1 | factual | how long is a refresh token good for? | {path} | 30 days | tests 1 fact | keep |",
                      text)

    def test_an_unparseable_reply_is_skipped_and_counted_with_no_retry(self):
        client = FakeClient({"services/alpha.md": "I cannot help with that.",
                             "services/beta.md": json.dumps({"candidates": [cand("factual", "beta logs?", "90 days")]})},
                            critiques={"beta logs?": "keep it"})
        code, text, stdout = self.run_main(client, "--pairs", "0")
        self.assertEqual(code, 0)
        self.assertEqual(len(client.calls), 3)  # 2 drafts, 1 critique, no retry
        self.assertIn("unparseable replies: 2", stdout)
        self.assertIn("| cf1 | factual | beta logs? | services/beta.md | 90 days | tests 1 fact | drop | "
                      "no critique: the reply was not JSON |", text)

    def test_a_candidate_with_missing_fields_counts_as_unparseable(self):
        client = FakeClient({"services/alpha.md": json.dumps({"candidates": [{"kind": "factual", "query": "x?"}]}),
                             "services/beta.md": json.dumps({"something": "else"})})
        code, text, stdout = self.run_main(client, "--pairs", "0")
        self.assertEqual(code, 0)
        self.assertEqual(len(client.calls), 2)
        self.assertIn("unparseable replies: 2", stdout)
        self.assertFalse([line for line in text.splitlines() if line.startswith("| c")])

    def test_refuses_a_missing_or_non_eu_model_before_any_call(self):
        for arn in (None, "arn:aws:bedrock:eu-west-1:111122223333:inference-profile/us.anthropic.x-v1:0"):
            client = FakeClient({})
            with self.subTest(arn=arn):
                code, text, _ = self.run_main(client, env_arn=arn)
                self.assertEqual(code, 2)
                self.assertIsNone(text)
                self.assertEqual(client.calls, [])

    def test_refuses_to_write_the_evaluation_set_before_any_call(self):
        client = FakeClient({})
        with tempfile.TemporaryDirectory() as tmp, unittest.mock.patch.dict("os.environ", {d.MODEL_ENV: EU_ARN}), \
                contextlib.redirect_stderr(io.StringIO()):
            write_corpus(pathlib.Path(tmp) / "corpus")
            target = pathlib.Path(tmp) / "evaluation_set.json"
            code = d.main(["--corpus", str(pathlib.Path(tmp) / "corpus"), "--out", str(target)], client=client)
            self.assertEqual(code, 2)
            self.assertFalse(target.exists())
        self.assertEqual(client.calls, [])


if __name__ == "__main__":
    unittest.main()
