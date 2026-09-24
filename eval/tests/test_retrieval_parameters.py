"""The harness must ask the engine the same question the serving path asks.

These are the Python half of `contracts/retrieval-parameters.contract.json`; the TypeScript half is
`src/adapters/bedrock/retrieval-parameters.contract.test.ts`, which drives the real adapter and
asserts it sends what this file reads. Neither test can see the other's code - the contract is the
only thing they share, which is the point.
"""
from __future__ import annotations

import json
import pathlib
import sys
import unittest

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from run_eval import BACKENDS, CONTRACT, retrieval_configuration, _retrieve_uris  # noqa: E402

CONTRACT_FILE = HERE.parent.parent / "contracts" / "retrieval-parameters.contract.json"


class FakeAgentRuntime:
    """Records the request instead of calling AWS."""

    def __init__(self, results: list[dict] | None = None) -> None:
        self.calls: list[dict] = []
        self._results = results if results is not None else []

    def retrieve(self, **kwargs):
        self.calls.append(kwargs)
        return {"retrievalResults": self._results}


def _uri(name: str) -> dict:
    return {"location": {"s3Location": {"uri": f"s3://corpus/{name}"}}}


class RetrievalParameterContract(unittest.TestCase):
    def test_the_contract_file_is_where_the_typescript_side_looks_for_it(self):
        # This replaces a test that compared `CONTRACT` against a fresh parse of the same path - a
        # tautology that could never fail, named as if it proved cross-language linkage. What is
        # actually checkable from Python is that the file lives where the TypeScript test resolves
        # it (`../../../contracts/retrieval-parameters.contract.json` from src/adapters/bedrock/)
        # and carries the keys that side reads. If it moves, this goes red here too, rather than
        # only in the other language.
        self.assertTrue(CONTRACT_FILE.is_file(), f"contract missing at {CONTRACT_FILE}")
        ts_view = CONTRACT_FILE.parent.parent / "src" / "adapters" / "bedrock"
        self.assertTrue(
            (ts_view / "retrieval-parameters.contract.test.ts").is_file(),
            "the TypeScript half of this contract is gone; the Python side is now unanchored",
        )
        self.assertEqual(
            set(CONTRACT["s3-vectors"]["vectorSearchConfiguration"]), {"numberOfResults", "filter"}
        )

    def test_s3_vectors_sends_the_deprecation_filter(self):
        # The defect this suite exists for: without the filter, a DEPRECATED document can be
        # retrieved and scored as a correct hit - one the serving path is built never to cite.
        config = retrieval_configuration("s3-vectors")
        self.assertEqual(
            config["vectorSearchConfiguration"]["filter"],
            {"notEquals": {"key": "deprecated", "value": True}},
        )

    def test_s3_vectors_sends_the_serving_paths_breadth_not_a_convenient_number(self):
        config = retrieval_configuration("s3-vectors")
        self.assertEqual(
            config["vectorSearchConfiguration"]["numberOfResults"],
            CONTRACT["s3-vectors"]["vectorSearchConfiguration"]["numberOfResults"],
        )

    def test_managed_kb_sends_no_configuration_because_it_rejects_one(self):
        # A MANAGED KB answers vectorSearchConfiguration with a 400, so "send it anyway" is not a
        # safe default - the harness has to know which engine it is pointed at.
        self.assertIsNone(retrieval_configuration("managed-kb"))

    def test_an_explicit_top_k_overrides_breadth_but_never_drops_the_filter(self):
        config = retrieval_configuration("s3-vectors", top_k=3)
        self.assertEqual(config["vectorSearchConfiguration"]["numberOfResults"], 3)
        self.assertIn("filter", config["vectorSearchConfiguration"])

    def test_every_backend_in_the_contract_is_offered_on_the_command_line(self):
        self.assertEqual(set(BACKENDS), {k for k in CONTRACT if not k.startswith("_")})
        self.assertIn("s3-vectors", BACKENDS)


class RetrieveRequestShape(unittest.TestCase):
    def test_s3_vectors_request_carries_the_configuration(self):
        client = FakeAgentRuntime([_uri("a.md")])
        _retrieve_uris(client, "kb-1", "how do I deploy?", "s3-vectors", None)
        sent = client.calls[0]
        self.assertEqual(sent["knowledgeBaseId"], "kb-1")
        self.assertEqual(
            sent["retrievalConfiguration"], retrieval_configuration("s3-vectors")
        )

    def test_managed_kb_request_omits_the_key_entirely(self):
        client = FakeAgentRuntime([_uri("a.md")])
        _retrieve_uris(client, "kb-1", "q", "managed-kb", None)
        # Present-but-None would still be sent by boto3 and rejected; the key must be absent.
        self.assertNotIn("retrievalConfiguration", client.calls[0])

    def test_s3_vectors_does_not_re_slice_what_the_engine_already_bounded(self):
        # Asking for k and then slicing to k is harmless; asking for k and slicing to something
        # else would silently narrow the measured set. Assert we return what the engine returned.
        client = FakeAgentRuntime([_uri(f"{i}.md") for i in range(12)])
        uris = _retrieve_uris(client, "kb-1", "q", "s3-vectors", None)
        self.assertEqual(len(uris), 12)

    def test_managed_kb_still_bounds_client_side_because_it_ignored_the_request(self):
        client = FakeAgentRuntime([_uri(f"{i}.md") for i in range(10)])
        uris = _retrieve_uris(client, "kb-1", "q", "managed-kb", 4)
        self.assertEqual(len(uris), 4)

    def test_results_without_an_s3_location_are_skipped_not_counted_as_hits(self):
        client = FakeAgentRuntime([{"content": {"text": "no location"}}, _uri("real.md")])
        uris = _retrieve_uris(client, "kb-1", "q", "s3-vectors", None)
        self.assertEqual(uris, ["s3://corpus/real.md"])

    def test_managed_kb_is_bounded_on_the_DEFAULT_path_not_just_an_explicit_top_k(self):
        # The defect: `uris[: (top_k or len(uris))]` applied NO bound when top_k was None - which
        # is the default - while the comment above it claimed the legacy engine "still needs the
        # client-side bound". Every test covered an explicit --top-k, so the default path, the one
        # that actually runs, was the untested one.
        contract_k = CONTRACT["s3-vectors"]["vectorSearchConfiguration"]["numberOfResults"]
        client = FakeAgentRuntime([_uri(f"{i}.md") for i in range(50)])
        uris = _retrieve_uris(client, "kb-1", "q", "managed-kb", None)
        self.assertEqual(len(uris), contract_k)

    def test_top_k_zero_returns_nothing_rather_than_everything(self):
        # `top_k or <fallback>` is falsy on 0, so --top-k 0 returned ALL results - the inverse of
        # the request. (main() now also rejects 0 on the command line; this pins the function.)
        client = FakeAgentRuntime([_uri(f"{i}.md") for i in range(50)])
        self.assertEqual(_retrieve_uris(client, "kb-1", "q", "managed-kb", 0), [])


class CommandLineValidation(unittest.TestCase):
    def test_out_of_range_top_k_is_refused_before_any_aws_call(self):
        # Bedrock documents numberOfResults as 1-100. Unvalidated, 0 or -1 reached the API and died
        # with a ValidationException partway through the golden set - after spending cap units.
        import subprocess

        for bad in ("0", "-1", "101"):
            proc = subprocess.run(
                [sys.executable, str(HERE.parent / "run_eval.py"),
                 "--kb-id", "kb-1", "--backend", "s3-vectors", "--top-k", bad],
                capture_output=True, text=True,
            )
            self.assertNotEqual(proc.returncode, 0, f"--top-k {bad} was accepted")
            self.assertIn("--top-k must be between 1 and 100", proc.stderr)

    def test_backend_is_required_with_no_default(self):
        import subprocess

        proc = subprocess.run(
            [sys.executable, str(HERE.parent / "run_eval.py"), "--kb-id", "kb-1"],
            capture_output=True, text=True,
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("--backend", proc.stderr)


if __name__ == "__main__":
    unittest.main()
