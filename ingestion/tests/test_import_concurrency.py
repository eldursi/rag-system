"""Acceptance 5 and spec 9.7: the result does not depend on concurrency or on how many executions it takes.

The ImportSource Map gives each project_or_space its own item, so concurrency changes only the order in which calls on
different projects_or_spaces interleave. Each call here stops at its first checkpoint (the time margin), so every project_or_space
needs several calls. Concurrency 1, 3 and 5 must leave the same corpus and checkpoints (F15). D-265 has no round cap or deadline; an execution can still end early
(its 12 h timeout, or the 25,000-event history backstop). A project_or_space it left unfinished resumes from its
checkpoint in the next execution and ends with the same corpus as 1 long run.
"""
from __future__ import annotations

import unittest
from types import SimpleNamespace

from common.retry import WaitRequired
from common.checkpoint_store import CheckpointConflict
from common.import_worker import CHECKPOINT_EVERY, TIME_MARGIN_MS, import_batch
from gitlab_import.adapter import GitLabAdapter
from gitlab_import.models import Identifier
from tests.support.sources import FakeGitLab, gitlab_doc
from tests.support.stores import Store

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
    """Conditional per-project_or_space checkpoint objects, like CheckpointStore."""

    def __init__(self):
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.revision = 0

    def read(self, project_or_space):
        return self.objects.get(project_or_space, (None, None))

    def write(self, project_or_space, body, etag):
        if self.objects.get(project_or_space, (None, None))[1] != etag:
            raise CheckpointConflict(project_or_space)
        self.revision += 1
        self.objects[project_or_space] = (body, str(self.revision))
        return str(self.revision)


class Lock:
    def holder(self, source):
        return {"lockOwner": "import#run", "lockExpiresAt": "2999-01-01T00:00:00Z"}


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
        self.store, self.checkpoints = Store(), Checkpoints()
        self.wiring = SimpleNamespace(adapter=GitLabAdapter(source or FakeGitLab(corpus())), store=self.store)
        self.calls = 0

    def call(self, project_or_space):
        self.calls += 1
        event = {"source": "gitlab", "projectOrSpace": project_or_space, "owner": "import#run"}
        try:
            return import_batch(event, OneCheckpointCall(f"call-{self.calls}"), "gitlab", self.wiring, Lock(),
                                    self.checkpoints, now=self.now)
        except RuntimeError:  # a killed call: the child ends `unsafe` (ReturnUnsafeWrites)
            return {"status": "unsafe"}

    now = None

    def run(self, concurrency, item_calls=None, budget=None):
        """1 execution: the Map with ``concurrency`` children in flight, calls interleaved. A child loops on
        ``more`` and ``retry`` (its Retry-After wait) and ends on ``complete``, ``failed`` or ``unsafe``.
        The execution can end early: ``item_calls`` stops each child after that many calls, ``budget`` stops
        the whole execution after that many calls. A child stopped early is ``unfinished``; it sends no request."""
        waiting, active, outcomes = list(PROJECTS), [], {}
        made, calls = {}, 0
        while waiting or active:
            while waiting and len(active) < concurrency:
                active.append(waiting.pop(0))
            for project_or_space in list(active):
                if budget is not None and calls >= budget:  # the execution ended: no more worker calls
                    outcomes[project_or_space] = "unfinished"
                    active.remove(project_or_space)
                    continue
                calls += 1
                out = self.call(project_or_space)
                made[project_or_space] = made.get(project_or_space, 0) + 1
                if out["status"] in ("complete", "failed", "unsafe"):
                    outcomes[project_or_space] = out["status"]
                elif out["status"] not in ("more", "retry"):
                    raise AssertionError(f"not a worker status: {out}")
                elif item_calls is not None and made[project_or_space] >= item_calls:
                    outcomes[project_or_space] = "unfinished"
                else:
                    continue
                active.remove(project_or_space)
        return outcomes

    def snapshot(self):
        return (dict(self.store.objects), {s: body for s, (body, _) in self.checkpoints.objects.items()})


class TestConcurrencyGivesTheSameResult(unittest.TestCase):
    def test_concurrency_1_3_and_5_give_the_same_corpus_checkpoints(self):
        results = {}
        for concurrency in (1, 3, 5):
            world = World()
            self.assertEqual(set(world.run(concurrency).values()), {"complete"})
            results[concurrency] = world.snapshot()
        self.assertEqual(results[3], results[1])
        self.assertEqual(results[5], results[1])

    def test_two_projects_with_one_identifier_keep_both_documents(self):
        world = World()
        world.run(3)
        for key in ["gitlab/team/a/doc-0.md", "gitlab/team/b/doc-0.md"]:
            self.assertIn(key, world.store.objects)
            self.assertIn(key + ".metadata.json", world.store.objects)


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
                self.assertEqual(first["team/b"], "unsafe")  # no request this execution; others still ran
                self.assertEqual(first["team/c"], "complete")  # the wait resumed in the same run
                self.assertEqual({o for s, o in first.items() if s not in ("team/b",)}, {"complete"})
                world.now += timedelta(hours=1)  # the next run: the killed call's claim has expired
                self.assertEqual(set(world.run(concurrency).values()), {"complete"})
                self.assertEqual(world.snapshot(), clean.snapshot())


class TestProgressAcrossExecutions(unittest.TestCase):
    def test_a_project_unfinished_when_its_execution_ends_completes_in_a_later_execution_with_the_same_corpus(self):
        long_run = World()
        long_run.run(1)

        capped = World()
        outcomes = [capped.run(2, item_calls=2) for _ in range(3)]
        # team/c needs 6 calls (5 full chunks, then the last 3 documents): unfinished twice, complete in the 3rd run.
        self.assertEqual([o["team/c"] for o in outcomes], ["unfinished", "unfinished", "complete"])
        self.assertEqual(set(outcomes[2].values()), {"complete"})
        self.assertEqual(capped.snapshot(), long_run.snapshot())



class TestExecutionsThatEndEarly(unittest.TestCase):
    """An execution that ends early (timeout or history backstop) sends no request; the next schedule starts the
    allowlist again, in order. Progress is kept
    per project_or_space, so a project_or_space finished once costs 1 call afterwards (its HEAD is unchanged). The tail is not starved
    while 1 run can afford 1 call per project_or_space plus some new work: here 6 projects_or_spaces need 24 calls in all, and each run
    affords 8."""

    def test_repeated_executions_that_end_early_complete_every_project_with_the_same_corpus(self):
        reference = World()
        reference.run(3)
        world, history = World(), []
        for _ in range(10):
            outcomes = world.run(3, budget=8)
            history.append(sorted(s for s, o in outcomes.items() if o == "complete"))
            if len(history[-1]) == len(PROJECTS):
                break
        self.assertEqual(history[-1], sorted(PROJECTS))
        self.assertGreater(len(history), 1)  # the first execution ended early
        self.assertNotIn("team/f", history[0])  # the tail waited, then finished in a later run
        self.assertEqual(world.snapshot(), reference.snapshot())

    def test_the_capacity_limit_a_run_that_cannot_afford_1_call_per_scope_starves_the_tail(self):
        # Not a scheduling defect: below 1 call per project_or_space per run, no order helps. The source then reports
        # no request on every run, so its freshness alarm fires (D-27). 6 projects_or_spaces, 5 calls per run.
        world = World()
        for _ in range(12):
            outcomes = world.run(3, budget=5)
        self.assertEqual(outcomes["team/f"], "unfinished")


if __name__ == "__main__":
    unittest.main()
