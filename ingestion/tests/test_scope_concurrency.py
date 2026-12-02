"""Acceptance 5 and spec 9.7: the result does not depend on concurrency or on how many executions it takes.

The ExportSource Map gives each scope its own item, so concurrency changes only the order in which calls on
different scopes interleave. Each call here stops at its first checkpoint (the time margin), so every scope
needs several calls. Concurrency 1, 3 and 5 must leave the same corpus, checkpoints and exact rows (F15: 2
projects with 1 identifier give 2 rows). A scope that needs more rounds than 1 execution allows resumes from
its checkpoint in the next execution and ends with the same corpus as 1 long run.
"""
from __future__ import annotations

import unittest
from types import SimpleNamespace

from common.retry import WaitRequired
from common.scope_checkpoint_store import CheckpointConflict
from common.scope_worker import CHECKPOINT_EVERY, TIME_MARGIN_MS, export_one_scope
from gitlab_export.adapter import GitLabAdapter
from gitlab_export.models import Identifier
from tests.support.sources import FakeGitLab, gitlab_doc
from tests.support.stores import Exact, Store

PROJECTS = ("team/a", "team/b", "team/c", "team/d", "team/e", "team/f")
SHARED = Identifier("route", "/shared")


def corpus():
    docs = []
    for n, project in enumerate(PROJECTS):
        for i in range(CHECKPOINT_EVERY * (1 + 2 * (n % 3)) + 3):  # 1, 3 or 5 full chunks and a bit per project
            ids = (SHARED,) if i == 0 and n < 2 else ((Identifier("route", f"/{project}/{i}"),) if i % 7 == 0 else ())
            docs.append(gitlab_doc(f"doc-{i}.md", repo=project, body=f"{project} {i}", ids=ids))
    return docs


class Checkpoints:
    """Conditional per-scope checkpoint objects, like ScopeCheckpointStore."""

    def __init__(self):
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.revision = 0

    def read(self, scope):
        return self.objects.get(scope, (None, None))

    def write(self, scope, body, etag):
        if self.objects.get(scope, (None, None))[1] != etag:
            raise CheckpointConflict(scope)
        self.revision += 1
        self.objects[scope] = (body, str(self.revision))
        return str(self.revision)


class Lock:
    def holder(self, source):
        return {"lockOwner": "export#run"}


class OneCheckpointCall:
    """A Lambda call that reaches the time margin after its first checkpoint."""

    def __init__(self, name):
        self.aws_request_id, self.checks = name, 0

    def get_remaining_time_in_millis(self):
        self.checks += 1
        return TIME_MARGIN_MS + 1 if self.checks <= 1 else TIME_MARGIN_MS


class Faulty(FakeGitLab):
    """Injected faults: the 1st read in ``crash`` kills its Lambda call; the 1st read in ``limited`` gets a long
    Retry-After."""

    def __init__(self, docs, crash=None, limited=None):
        super().__init__(docs)
        self.crash, self.limited = crash, limited

    def read_file(self, ref):
        if ref.repo == self.crash:
            self.crash = None
            raise RuntimeError("Lambda killed")
        if ref.repo == self.limited:
            self.limited = None
            raise WaitRequired(900)
        return super().read_file(ref)


class World:
    def __init__(self, source=None):
        self.store, self.exact, self.checkpoints = Store(), Exact(), Checkpoints()
        self.wiring = SimpleNamespace(adapter=GitLabAdapter(source or FakeGitLab(corpus())), store=self.store, exact=self.exact)
        self.calls = 0

    def call(self, scope):
        self.calls += 1
        event = {"source": "gitlab", "scope": scope, "owner": "export#run"}
        try:
            return export_one_scope(event, OneCheckpointCall(f"call-{self.calls}"), "gitlab", self.wiring, Lock(),
                                    self.checkpoints, now=self.now)
        except RuntimeError:  # a killed call: the Map item ends `killed`
            return {"status": "done", "outcome": "killed"}

    now = None

    def run(self, concurrency, max_rounds=100, budget=None):
        """1 execution: the Map with ``concurrency`` items in flight, calls interleaved round by round. ``budget``
        models the export deadline: after that many worker calls, every round ends ``incomplete`` with no call."""
        waiting, active, outcomes = list(PROJECTS), [], {}
        rounds, calls = {}, 0
        while waiting or active:
            while waiting and len(active) < concurrency:
                active.append(waiting.pop(0))
            for scope in list(active):
                if budget is not None and calls >= budget:  # past the deadline: no worker call
                    outcomes[scope] = "incomplete"
                    active.remove(scope)
                    continue
                calls += 1
                out = self.call(scope)
                rounds[scope] = rounds.get(scope, 0) + 1
                if out["status"] == "done":
                    outcomes[scope] = out["outcome"]
                elif rounds[scope] >= max_rounds:
                    outcomes[scope] = "incomplete"
                else:
                    continue
                active.remove(scope)
        return outcomes

    def snapshot(self):
        return (dict(self.store.objects), {s: body for s, (body, _) in self.checkpoints.objects.items()}, dict(self.exact.rows))


class TestConcurrencyGivesTheSameResult(unittest.TestCase):
    def test_concurrency_1_3_and_5_give_the_same_corpus_checkpoints_and_exact_rows(self):
        results = {}
        for concurrency in (1, 3, 5):
            world = World()
            self.assertEqual(set(world.run(concurrency).values()), {"complete"})
            results[concurrency] = world.snapshot()
        self.assertEqual(results[3], results[1])
        self.assertEqual(results[5], results[1])

    def test_f15_two_projects_with_one_identifier_keep_2_rows(self):
        world = World()
        world.run(3)
        shared = sorted(doc for key, doc in world.exact.rows if key == SHARED.key)
        self.assertEqual(shared, ["gitlab/team/a/doc-0.md", "gitlab/team/b/doc-0.md"])


class TestFailureInjection(unittest.TestCase):
    def test_concurrency_1_3_and_5_with_a_killed_scope_and_a_429_scope_end_like_a_clean_run(self):
        from datetime import datetime, timedelta, timezone

        clean = World()
        clean.run(1)
        for concurrency in (1, 3, 5):
            with self.subTest(concurrency=concurrency):
                world = World(Faulty(corpus(), crash="team/b", limited="team/c"))
                world.now = datetime(2026, 12, 2, tzinfo=timezone.utc)
                first = world.run(concurrency)
                self.assertEqual(first["team/b"], "killed")  # the source is `interrupted`; others still ran
                self.assertEqual(first["team/c"], "complete")  # the wait resumed in the same run
                self.assertEqual({o for s, o in first.items() if s not in ("team/b",)}, {"complete"})
                world.now += timedelta(hours=1)  # the next run: the killed call's claim has expired
                self.assertEqual(set(world.run(concurrency).values()), {"complete"})
                self.assertEqual(world.snapshot(), clean.snapshot())


class TestProgressAcrossExecutions(unittest.TestCase):
    def test_a_scope_past_the_round_cap_completes_in_a_later_execution_with_the_same_corpus(self):
        long_run = World()
        long_run.run(1)

        capped = World()
        outcomes = [capped.run(2, max_rounds=2) for _ in range(3)]
        # team/c needs 6 calls (5 full chunks, then the last 3 documents): incomplete twice, complete in the 3rd run.
        self.assertEqual([o["team/c"] for o in outcomes], ["incomplete", "incomplete", "complete"])
        self.assertEqual(set(outcomes[2].values()), {"complete"})
        self.assertEqual(capped.snapshot(), long_run.snapshot())



class TestDeadlineLimitedRuns(unittest.TestCase):
    """Spec 9.7: each run stops at its deadline; the next starts the allowlist again, in order. Progress is kept
    per scope, so a scope finished once costs 1 call afterwards (its HEAD is unchanged). The tail is not starved
    while 1 run can afford 1 call per scope plus some new work: here 6 scopes need 24 calls in all, and each run
    affords 8."""

    def test_repeated_deadline_limited_runs_complete_every_scope_with_the_same_corpus(self):
        reference = World()
        reference.run(3)
        world, history = World(), []
        for _ in range(10):
            outcomes = world.run(3, budget=8)
            history.append(sorted(s for s, o in outcomes.items() if o == "complete"))
            if len(history[-1]) == len(PROJECTS):
                break
        self.assertEqual(history[-1], sorted(PROJECTS))
        self.assertGreater(len(history), 1)  # the first run hit the deadline
        self.assertNotIn("team/f", history[0])  # the tail waited, then finished in a later run
        self.assertEqual(world.snapshot(), reference.snapshot())

    def test_the_capacity_limit_a_run_that_cannot_afford_1_call_per_scope_starves_the_tail(self):
        # Not a scheduling defect: below 1 call per scope per run, no order helps. The source then reports
        # `incomplete` on every run, so its freshness alarm fires (D-27). 6 scopes, 5 calls per run.
        world = World()
        for _ in range(12):
            outcomes = world.run(3, budget=5)
        self.assertEqual(outcomes["team/f"], "incomplete")


if __name__ == "__main__":
    unittest.main()
