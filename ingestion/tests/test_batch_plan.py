"""Design 69 v5.3 section 7: the batch plan, a pure function of the allowlist and the Sync State.

The numbers come from ``contracts/sync-protocol.contract.json`` (``plan``), the 1 file that the
TypeScript ExportAll bound reads too. New scopes (no cursor in the Sync State) go first, then known
scopes, each in sorted allowlist order. A batch closes when the next scope would pass the budget;
there is no cap on the number of batches (D6). The plan holds scope names only (D15).
"""
from __future__ import annotations

import json
import pathlib
import unittest

from common.protocol import load_protocol, plan_batches

CONTRACTS = pathlib.Path(__file__).resolve().parents[2] / "contracts"
PLAN = load_protocol(CONTRACTS)["plan"]


def names(prefix: str, count: int) -> list[str]:
    return [f"{prefix}-{i:04d}" for i in range(count)]


class TestPlanSizes(unittest.TestCase):
    """Section 7.3: the first import and the steady state of each source end in 1 run."""

    def test_960_new_gitlab_projects_make_48_batches_of_20(self):
        plan = plan_batches(names("group/project", 960), set(), PLAN, "gitlab")
        self.assertEqual(len(plan), 48)
        self.assertEqual({len(b["scopes"]) for b in plan}, {20})

    def test_960_known_gitlab_projects_make_5_batches(self):
        projects = names("group/project", 960)
        self.assertEqual(len(plan_batches(projects, set(projects), PLAN, "gitlab")), 5)

    def test_127_new_confluence_spaces_make_26_batches_the_last_with_2(self):
        plan = plan_batches(names("SPACE", 127), set(), PLAN, "confluence")
        self.assertEqual(len(plan), 26)
        self.assertEqual(len(plan[-1]["scopes"]), 2)

    def test_127_known_confluence_spaces_make_1_batch(self):
        spaces = names("SPACE", 127)
        self.assertEqual(len(plan_batches(spaces, set(spaces), PLAN, "confluence")), 1)

    def test_no_cap_on_the_number_of_batches(self):
        self.assertEqual(len(plan_batches(names("group/project", 4_000), set(), PLAN, "gitlab")), 200)


class TestPlanOrder(unittest.TestCase):
    def test_new_scopes_come_first_then_known_each_in_sorted_order(self):
        plan = plan_batches(["b", "d", "a", "c"], {"a", "d"}, PLAN, "gitlab")
        self.assertEqual([s for b in plan for s in b["scopes"]], ["b", "c", "a", "d"])

    def test_batches_are_numbered_in_plan_order(self):
        plan = plan_batches(names("group/project", 45), set(), PLAN, "gitlab")
        self.assertEqual([b["index"] for b in plan], [0, 1, 2])

    def test_a_scope_heavier_than_the_budget_gets_a_batch_of_its_own(self):
        heavy = {"batchBudgetSeconds": 60, "sources": {"x": {"callsPerMinute": 10, "newScopeCalls": 25, "knownScopeCalls": 3}}}
        plan = plan_batches(["k1", "k2", "n1", "n2"], {"k1", "k2"}, heavy, "x")
        self.assertEqual([b["scopes"] for b in plan], [["n1"], ["n2"], ["k1", "k2"]])


class TestPlanShape(unittest.TestCase):
    def test_each_batch_holds_only_its_index_and_scope_names(self):
        for batch in plan_batches(["team/a", "team/b"], {"team/b"}, PLAN, "gitlab"):
            self.assertEqual(set(batch), {"index", "scopes"})
            self.assertTrue(all(isinstance(s, str) for s in batch["scopes"]))

    def test_the_plan_for_960_gitlab_paths_is_under_64_kb(self):
        projects = [f"engineering/platform-team/service-{i:04d}-documentation" for i in range(960)]
        encoded = json.dumps(plan_batches(projects, set(), PLAN, "gitlab")).encode("utf-8")
        self.assertLess(len(encoded), 64 * 1024)


if __name__ == "__main__":
    unittest.main()
