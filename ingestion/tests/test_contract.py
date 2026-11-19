"""Design 69 v5.3 section 5: the exporter side of ``contracts/sync-protocol.contract.json``.

Each action's contract example runs through the real ``run_export`` and must return exactly the
contract's output. ``summarise`` turns the batch results of 1 source into 1 outcome; a malformed
result gives ``failed``, never an exception (section 5.2).
"""
from __future__ import annotations

import json
import unittest

from common.protocol import load_protocol, summarise
from tests.sync_support import CONTRACTS, confluence, invoke, wiring
from tests.test_engine import Store
from tests.test_source_record import FakeControlTable
from gitlab_export.adapter import GitLabAdapter
from tests.fakes import FakeGitLab
from gitlab_export.models import SourceDoc

PROTOCOL = load_protocol(CONTRACTS)
ACTIONS = PROTOCOL["actions"]


def gitlab_build(store=None):
    doc = SourceDoc("a.md", "team/docs", "sha", "# A", "https://gitlab.example.com/team/docs/-/blob/main/a.md", "A")
    return wiring(GitLabAdapter(FakeGitLab([doc])), store or Store())


def hold(table, owner):
    table.items["lock#gitlab"] = {"pk": "lock#gitlab", "leaseOwner": owner,
                                  "leaseExpiresAt": "2999-01-01T00:00:00Z", "acquiredAt": "2026-11-19T03:00:00Z"}


class TestEveryActionMatchesItsExample(unittest.TestCase):
    def _run(self, name, build=None, holder=None):
        example = ACTIONS[name]["example"]
        self.assertEqual(sorted(example["in"]), sorted(ACTIONS[name]["in"]))
        table = FakeControlTable()
        if holder:
            hold(table, holder)
        return example, invoke(table, example["in"], build)

    def test_acquire(self):
        example, out = self._run("acquire", gitlab_build())
        self.assertEqual(out, example["out"])
        self.assertEqual(sorted(out), sorted(ACTIONS["acquire"]["out"]["planned"]))
        self.assertEqual(sorted(out["batches"][0]), sorted(ACTIONS["acquire"]["batch"]))

    def test_export_batch(self):
        example, out = self._run("exportBatch", gitlab_build(), holder=ACTIONS["exportBatch"]["example"]["in"]["owner"])
        self.assertEqual(out, example["out"])
        self.assertEqual(sorted(out), sorted(ACTIONS["exportBatch"]["out"]))

    def test_summarise(self):
        example, out = self._run("summarise")
        self.assertEqual(out, example["out"])
        self.assertEqual(sorted(out["export"]), sorted(ACTIONS["summarise"]["export"]))

    def test_release(self):
        example, out = self._run("release", holder="export#run-1")
        self.assertEqual(out, example["out"])

    def test_commit(self):
        example, out = self._run("commit", holder="ingest#run-1")
        self.assertEqual(out, example["out"])

    def test_the_summarise_output_is_the_export_of_a_usable_ingest_all_input_entry(self):
        entry = PROTOCOL["ingestAllInput"]["example"]["sources"][0]
        self.assertEqual(entry["export"], ACTIONS["summarise"]["example"]["out"]["export"])
        self.assertEqual(ACTIONS["commit"]["example"]["in"]["export"], entry["export"])

    def test_every_owner_fits_the_contract_length(self):
        self.assertEqual(len("ingest#" + "x" * 80), PROTOCOL["owners"]["maxLength"])  # 80: the Step Functions name limit


def batch(index=0, complete=True, quarantined=0, stale=0):
    return {"index": index, "complete": complete, "quarantined": quarantined, "stale": stale}


STARTED = "2026-11-19T03:00:04.123Z"


class TestSummarise(unittest.TestCase):
    def test_every_batch_complete_is_ok_with_the_summed_counts(self):
        out = summarise(STARTED, [batch(0, quarantined=1), batch(1, stale=2)])
        self.assertEqual(out, {"outcome": "ok", "export": {
            "exportComplete": True, "snapshotCapturedAt": "2026-11-19T03:00:04Z", "quarantined": 1, "stale": 2}})

    def test_any_batch_incomplete_is_incomplete(self):
        out = summarise(STARTED, [batch(0), batch(1, complete=False)])
        self.assertEqual(out["outcome"], "incomplete")
        self.assertFalse(out["export"]["exportComplete"])

    def test_malformed_results_are_failed(self):
        for batches in ([], None, [None], [{"index": 0}], [batch(complete="yes")], [batch(quarantined=True)],
                        [batch(stale=-1)], [batch(index="0")], "not a list"):
            self.assertEqual(summarise(STARTED, batches), {"outcome": "failed"}, batches)

    def test_a_malformed_start_time_is_failed(self):
        for started in ("", "yesterday", None, 3):
            self.assertEqual(summarise(started, [batch()]), {"outcome": "failed"}, started)

    def test_0_3_and_9_fraction_digits_round_down_to_the_second(self):
        cases = {
            "2026-11-19T03:00:04Z": "2026-11-19T03:00:04Z",
            "2026-11-19T03:00:04.123Z": "2026-11-19T03:00:04Z",
            "2026-11-19T03:00:04.123456789Z": "2026-11-19T03:00:04Z",
        }
        for started, expected in cases.items():
            self.assertEqual(summarise(started, [batch()])["export"]["snapshotCapturedAt"], expected)

    def test_summarise_through_the_handler_never_builds_the_wiring(self):
        out = invoke(FakeControlTable(), {"action": "summarise", "owner": "export#run-1", "source": "gitlab",
                                          "startedAt": STARTED, "batches": "garbage"})
        self.assertEqual(out, {"outcome": "failed"})


class TestBundledContract(unittest.TestCase):
    def test_the_contract_is_valid_json_with_a_plan_per_source(self):
        raw = json.loads((CONTRACTS / "sync-protocol.contract.json").read_text("utf-8"))
        self.assertEqual(set(raw["plan"]["sources"]), {"gitlab", "confluence"})
        self.assertEqual(raw, PROTOCOL)


if __name__ == "__main__":
    unittest.main()
