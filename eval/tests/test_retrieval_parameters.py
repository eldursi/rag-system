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
    def test_the_harness_reads_the_same_file_the_adapter_is_tested_against(self):
        self.assertEqual(CONTRACT, json.loads(CONTRACT_FILE.read_text()))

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


if __name__ == "__main__":
    unittest.main()
