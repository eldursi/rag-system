"""The sidecar has a hard 1 KB ceiling. D-44 bought back 30 points of headroom; this pins it.

D-25 as amended (2026-09-24): a Bedrock Knowledge Base **on** S3 Vectors allows 1 KB of custom
metadata total and 35 keys per vector, and AWS states that "if the metadata exceeds these limits,
the ingestion job will throw an exception". That is the binding cap for this system; the looser
2 KB / 50 keys figure is the raw S3 Vectors service limit and does not apply.

The failure mode is worth restating, because it is not the one the export already handles:

  * the oversized sidecar is written to S3 SUCCESSFULLY, at export time;
  * Bedrock rejects it later, at ``StartIngestionJob``;
  * so F3's incomplete-run check cannot catch it - that mechanism reports documents the exporter
    could not READ, and this one reads and writes fine;
  * the ingestion job fails for the WHOLE source and the watermark is withheld, so the index goes
    stale (D-75: answers then carry the stale warning).

One badly-named file could take down the service. When this file was written it made that cliff
visible and left the policy decision to the owner: a realistic enterprise document measured 969
bytes (95% of the cap) and one more directory level went over at 1045.

**D-44 acted on it.** ``repo`` and ``path`` left the sidecar - not a truncation and not an omitted
document, but the removal of two fields that were DUPLICATED inside ``url`` and read by nothing.
The same realistic document is now 717 bytes (70%), and the deeper path that used to exceed the cap
is 755. The numbers below are pinned so that re-adding a field moves them and someone has to look.
(Only the load-bearing ones are pinned exactly - see the note in each test.)

These call the REAL ``build_sidecar``. An earlier draft of this file rebuilt the attribute
dictionary by hand and therefore could not see exactly that - the mutation which added a field to
``build_sidecar`` passed.
"""
from __future__ import annotations

import glob
import json
import pathlib
import unittest

from common.engine import KB_METADATA_CAP_BYTES, KB_METADATA_CAP_KEYS
from confluence_export.content import build_page_sidecar
from confluence_export.models import ConfluencePage
from gitlab_export.content import build_sidecar, parse_front_matter, parse_identifiers
from gitlab_export.models import SourceDoc

#: D-25 as amended. Bedrock KB on S3 Vectors, not the raw service limit. The engine enforces it at
#: run time with a margin (D-61 amendment, ``engine.check_sidecar_cap``).
CAP_BYTES = KB_METADATA_CAP_BYTES
CAP_KEYS = KB_METADATA_CAP_KEYS

#: What `build_sidecar` emits for a DATED document after D-44. `repo` and `path` are deliberately
#: absent. `modified_at` is the only optional key - it appears only when front matter carries a
#: date - so an undated document emits EXPECTED_KEYS minus that one.
EXPECTED_KEYS = {"source", "commit", "url", "title", "deprecated", "modified_at"}


def sidecar(
    repo: str, path: str, title: str, *, dated: bool = True, host: str = "gitlab.example.com"
) -> bytes:
    """Bytes the REAL exporter would write for this document."""
    sha = "a" * 40
    front_matter = f"---\ntitle: {title}\n" + ("date: 2026-09-24\n" if dated else "") + "---\nbody"
    doc = SourceDoc(
        path=path,
        repo=repo,
        commit_sha=sha,
        content=front_matter,
        url=f"https://{host}/{repo}/-/blob/{sha}/{path}",
        title=title,
    )
    return build_sidecar(doc).encode("utf-8")


class SidecarShape(unittest.TestCase):
    def test_repo_and_path_are_not_written(self):
        # The D-44 regression guard. Re-adding either field costs ~250 bytes and walks the realistic
        # document back toward the cliff, so this is the assertion that must not be relaxed.
        attrs = json.loads(build_sidecar(
            SourceDoc(path="docs/a.md", repo="g/r", commit_sha="a" * 40,
                      content="---\ntitle: T\ndate: 2026-09-24\n---\nbody",
                      url="https://gitlab.example.com/g/r/-/blob/main/docs/a.md", title="T")
        ))["metadataAttributes"]
        self.assertEqual(set(attrs), EXPECTED_KEYS)
        self.assertNotIn("repo", attrs)
        self.assertNotIn("path", attrs)

    def test_the_dropped_values_are_still_recoverable_from_url(self):
        # Why dropping them is not a loss of information: both are still literally present in a
        # field the serving path DOES consume. This is the whole argument for D-44 over truncation
        # or omission, so it is asserted rather than left in a comment.
        raw = build_sidecar(
            SourceDoc(path="docs/runbooks/a.md", repo="group/sub/repo", commit_sha="a" * 40,
                      content="---\ntitle: T\n---\nbody",
                      url="https://gitlab.example.com/group/sub/repo/-/blob/main/docs/runbooks/a.md",
                      title="T")
        )
        url = json.loads(raw)["metadataAttributes"]["url"]["value"]["stringValue"]
        self.assertIn("group/sub/repo", url)
        self.assertIn("docs/runbooks/a.md", url)



class SidecarSizeBudget(unittest.TestCase):
    def test_the_envelope_is_now_under_half_the_cap(self):
        # Before D-44 this was 597 - more than half the budget spent before any real content. The
        # assertion direction is INVERTED from the original on purpose: the envelope dropping below
        # half is the result being guarded, not a regression.
        overhead = len(sidecar("a", "b", "c"))
        self.assertLess(overhead, CAP_BYTES // 2, "envelope grew back past half the cap")
        # Pinned so a new sidecar field cannot quietly consume the reclaimed room. One figure is
        # enough: the undated envelope is this minus the date delta asserted just below.
        self.assertEqual(overhead, 491, "sidecar envelope moved; headroom below is stale")

    def test_a_front_matter_date_still_costs_67_bytes(self):
        # Unchanged by D-44, and still the feature that spends headroom: freshness (slice 5) and
        # in-context dates (slice 6) both want every document dated.
        with_date = len(sidecar("g/r", "docs/a.md", "T", dated=True))
        without = len(sidecar("g/r", "docs/a.md", "T", dated=False))
        self.assertEqual(with_date - without, 67)

    def test_path_is_now_charged_once_not_twice(self):
        # The structural win, and the reason the cliff moved so far. `path` used to appear as its
        # own attribute AND inside the url, so a deep path cost double; it now appears only in the
        # url. Asserting the multiplier rather than a byte count states what actually changed.
        extra = "docs/runbooks/oncall/"
        short = len(sidecar("g/r", "a.md", "T"))
        deep = len(sidecar("g/r", f"{extra}a.md", "T"))
        self.assertEqual(deep - short, len(extra), "path is being charged more than once again")

    def test_a_realistic_enterprise_document_now_sits_at_70_percent(self):
        # Subgrouped repo, a documentation tree, and a descriptive title - none of it unusual.
        # This document measured 969 bytes (95%) before D-44.
        size = len(
            sidecar(
                "company/platform/core-services/identity/auth-platform",
                "documentation/operations/runbooks/incidents/authentication/"
                "token-audience-mismatch-auth-4031.md",
                "Token Audience Mismatch (AUTH-4031): Diagnosis, Mitigation and Escalation Runbook",
            )
        )
        self.assertLess(size, int(CAP_BYTES * 0.8), "headroom regressed toward the cliff")
        self.assertEqual(size, 717)

    def test_the_path_that_used_to_go_over_now_fits(self):
        # The exact document that exceeded the cap before D-44 (1045 bytes). Kept as the concrete
        # regression case: this is the failure that would have stopped the whole source.
        over_before = len(
            sidecar(
                "company/platform/core-services/identity/auth-platform",
                "documentation/operations/runbooks/incidents/authentication/severity-one/"
                "token-audience-mismatch-auth-4031-diagnosis-and-escalation.md",
                "Token Audience Mismatch (AUTH-4031): Diagnosis, Mitigation and Escalation Runbook",
            )
        )
        # No exact pin here: fitting under the cap IS the assertion, and the 717 above already
        # catches a drift in the envelope. A second exact number would only be a second thing to
        # update.
        self.assertLess(over_before, CAP_BYTES)



class SeededCorpusMatchesTheRealBuilder(unittest.TestCase):
    """The seed sidecars are generated by JavaScript, from a second copy of this shape."""

    def setUp(self):
        root = pathlib.Path(__file__).resolve().parents[2] / "sample-corpus"
        self.files = sorted(glob.glob(str(root / "**" / "*.metadata.json"), recursive=True))
        self.assertTrue(self.files, "no seeded sidecars found")

    def test_each_seeded_sidecar_equals_what_build_sidecar_emits(self):
        # scripts/gen-seed-sidecars.mjs reimplements build_sidecar in JavaScript, and the two DID
        # drift: when D-44 removed `repo` and `path` from the Python builder, regenerating the seed
        # corpus silently reproduced the old shape; the same happened to `identifiers` (D-166).
        # So build the REAL sidecar for every seed document and compare it, attribute by attribute,
        # to the committed one. Only `modified_at` is exempt: the seed documents carry no date, so
        # the generator assigns a deterministic one (the real builder would omit it).
        corpus = pathlib.Path(__file__).resolve().parents[2] / "sample-corpus"
        for f in self.files:
            sidecar_path = pathlib.Path(f)
            seeded = json.loads(sidecar_path.read_bytes())["metadataAttributes"]
            md_path = sidecar_path.with_name(sidecar_path.name[: -len(".metadata.json")])
            rel = md_path.relative_to(corpus).as_posix()
            content = md_path.read_text("utf-8")
            meta, _body = parse_front_matter(content)
            identifiers = parse_identifiers(meta["identifiers"]) if "identifiers" in meta else ()
            real = json.loads(build_sidecar(SourceDoc(
                path=rel, repo="meridian/handbook",
                commit_sha=seeded["commit"]["value"]["stringValue"], content=content,
                url=seeded["url"]["value"]["stringValue"],
                title=seeded["title"]["value"]["stringValue"], identifiers=identifiers,
            )))["metadataAttributes"]
            real.pop("modified_at", None)
            self.assertIn("modified_at", seeded)
            expected = {k: v for k, v in seeded.items() if k != "modified_at"}
            self.assertEqual(
                expected, real,
                f"{sidecar_path.name} disagrees with build_sidecar - regenerate the seed corpus",
            )

    def test_the_seeded_corpus_fits_with_room(self):
        # The seed is what a dev deploy indexes. Its longest sidecar is well inside the cap, which
        # is why this risk could never have been found by deploying the sample corpus.
        sizes = []
        for f in self.files:
            raw = pathlib.Path(f).read_bytes()
            sizes.append(len(raw))
            self.assertLessEqual(len(json.loads(raw)["metadataAttributes"]), CAP_KEYS)
        self.assertLess(max(sizes), CAP_BYTES)


if __name__ == "__main__":
    unittest.main()


def _page(**kw) -> ConfluencePage:
    base = dict(space="", page_id="", title="", version=1, url="", body_html="", updated_at=None, deprecated=False)
    base.update(kw)
    return ConfluencePage(**base)


class ConfluenceSidecarHasTheSameBudget(unittest.TestCase):
    """The cap is a property of the KNOWLEDGE BASE, not of the GitLab exporter.

    D-44 shrank the GitLab sidecar and this file pinned the result, but the Confluence builder was
    explicitly out of scope (`docs/archive/plans/sidecar-metadata-cap-plan.md`) on the reasoning that the
    Confluence path was unexercised. That reasoning no longer holds: the production deploy gate
    refuses until BOTH `gitlabProjects` and `confluenceSpaces` are configured, so a production
    deploy exercises this builder on day one.

    The consequence of exceeding the cap is not a dropped field. AWS: "If the metadata exceeds
    these limits, the ingestion job will throw an exception" - so one page fails the whole job, no
    watermark is written, and the index turns stale (D-75).

    Measured, not assumed: the Confluence envelope is SMALLER than GitLab's (419 vs 491) despite
    carrying two more keys, because `space`/`page_id`/`version` are short while GitLab spends 40
    bytes on a commit SHA. So this is a guard against regression, not a fix for a present overflow.
    """

    def test_envelope_leaves_most_of_the_budget_for_content(self) -> None:
        overhead = len(build_page_sidecar(_page()).encode())
        self.assertLess(overhead, CAP_BYTES // 2, "confluence envelope grew past half the cap")
        self.assertEqual(overhead, 419, "confluence envelope moved; the headroom below is stale")

    def test_a_realistic_page_stays_well_under_the_cap(self) -> None:
        size = len(build_page_sidecar(_page(
            space="ENGINEERING",
            page_id="123456789",
            version=42,
            url="https://company.atlassian.net/wiki/spaces/ENGINEERING/pages/123456789/Incident+Response+Runbook",
            title="Incident Response Runbook",
            updated_at="2026-09-01T10:00:00.000Z",
        )).encode())
        self.assertLess(size, int(CAP_BYTES * 0.8), "confluence headroom regressed toward the cliff")

    def test_a_long_title_and_deep_space_still_fit(self) -> None:
        # Long titles are the realistic way a Confluence page approaches the cap: the title is
        # charged twice, once on its own and once inside the page URL.
        size = len(build_page_sidecar(_page(
            space="PLATFORM-ENGINEERING",
            page_id="987654321012",
            version=137,
            url="https://company.atlassian.net/wiki/spaces/PLATFORM-ENGINEERING/pages/987654321012/"
                "Payments+Platform+Incident+Response+and+Escalation+Runbook+for+Tier+One+Services",
            title="Payments Platform Incident Response and Escalation Runbook for Tier One Services",
            updated_at="2026-09-01T10:00:00.000Z",
        )).encode())
        self.assertLess(size, CAP_BYTES, "a long-titled Confluence page would fail the ingestion job")
