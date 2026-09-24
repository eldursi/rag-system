"""The sidecar has a hard 1 KB ceiling and 5% of headroom on a realistic path.

D-25 as amended (2026-09-24): a Bedrock Knowledge Base **on** S3 Vectors allows 1 KB of custom
metadata total and 35 keys per vector, and AWS states that "if the metadata exceeds these limits,
the ingestion job will throw an exception". That is the binding cap for this system; the looser
2 KB / 50 keys figure is the raw S3 Vectors service limit and does not apply.

Nothing bounds the sidecar. ``build_sidecar`` writes ``repo``, ``path``, ``commit``, ``url`` and
``title`` verbatim, and ``MAX_EXACT_EVIDENCE_BYTES`` bounds the DynamoDB exact-evidence excerpt,
not this.

The failure mode is worth stating precisely, because it is not the one the export already handles:

  * the oversized sidecar is written to S3 SUCCESSFULLY, at export time;
  * Bedrock rejects it later, at ``StartIngestionJob``;
  * so F3's ``incomplete_keys`` cannot catch it - that mechanism reports documents the exporter
    could not READ, and this one reads and writes fine;
  * the ingestion job fails for the WHOLE source, the watermark is withheld, and after 28 hours the
    freshness gate closes answering entirely.

One badly-named file takes down the service. These tests do not fix that - choosing what gives way
(skip the document, truncate the title, shorten the envelope) is a policy decision with citation
consequences, and belongs to the owner. They make the cliff visible instead of invisible: these
call the REAL ``build_sidecar``, so adding a field to it moves the pinned numbers and someone has
to look. An earlier draft of this file rebuilt the attribute dictionary by hand and therefore could
not see exactly that - the mutation which added a field to ``build_sidecar`` passed.
"""
from __future__ import annotations

import unittest

from gitlab_export.content import build_sidecar
from gitlab_export.models import SourceDoc

#: D-25 as amended. Bedrock KB on S3 Vectors, not the raw service limit.
CAP_BYTES = 1024
CAP_KEYS = 35


def sidecar(
    repo: str, path: str, title: str, *, dated: bool = True, host: str = "gitlab.example.com"
) -> bytes:
    """Bytes the REAL exporter would write for this document.

    Calls ``build_sidecar`` rather than reconstructing its attribute set. An earlier version of
    this file rebuilt the dictionary by hand, which made every number below a measurement of the
    test rather than of the exporter: adding a field to ``build_sidecar`` left the pinned overhead
    untouched, so the one thing this file exists to notice was the one thing it could not see.
    """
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


class SidecarSizeBudget(unittest.TestCase):
    def test_the_envelope_alone_spends_more_than_half_the_cap(self):
        # With one-character repo/path/title there is still a commit SHA, a URL, two flags and the
        # typed `{"value":{"stringValue":...,"type":"STRING"}}` wrapper around every attribute.
        overhead = len(sidecar("a", "b", "c"))
        self.assertLess(overhead, CAP_BYTES)
        self.assertGreater(
            overhead, CAP_BYTES // 2, "if this drops, the envelope changed - re-measure the budget"
        )
        # Pinned so a new sidecar field cannot quietly consume the remaining room. Both figures,
        # because `modified_at` is dropped when a document has no front-matter date.
        self.assertEqual(overhead, 597, "sidecar envelope overhead moved; headroom below is stale")
        self.assertEqual(len(sidecar("a", "b", "c", dated=False)), 530)

    def test_a_front_matter_date_costs_67_bytes_of_a_1024_byte_budget(self):
        # `modified_at` only appears when the document carries a date - and freshness (slice 5) and
        # the in-context dates (slice 6) both want every document to have one. So the feature that
        # makes answers better is also the one that spends the remaining headroom.
        with_date = len(sidecar("g/r", "docs/a.md", "T", dated=True))
        without = len(sidecar("g/r", "docs/a.md", "T", dated=False))
        self.assertEqual(with_date - without, 67)

    def test_path_is_charged_twice(self):
        # Once as its own attribute, and again inside the URL. A deep path costs double, which is
        # the single biggest driver of the number below.
        short = len(sidecar("g/r", "a.md", "T"))
        deep = len(sidecar("g/r", "docs/runbooks/oncall/a.md", "T"))
        self.assertEqual(deep - short, 2 * len("docs/runbooks/oncall/"))

    def test_a_realistic_enterprise_document_reaches_95_percent_of_the_cap(self):
        # Subgrouped repo, a documentation tree, and a descriptive title - none of it unusual.
        size = len(
            sidecar(
                "company/platform/core-services/identity/auth-platform",
                "documentation/operations/runbooks/incidents/authentication/"
                "token-audience-mismatch-auth-4031.md",
                "Token Audience Mismatch (AUTH-4031): Diagnosis, Mitigation and Escalation Runbook",
            )
        )
        self.assertLess(size, CAP_BYTES, "already over the cap - the risk below is now live")
        self.assertGreater(
            size,
            int(CAP_BYTES * 0.9),
            "headroom improved; re-measure before relying on the ~6% figure recorded in docs",
        )
        # 969 of 1024 with a date, 902 without. The dated case is the one to plan against.
        self.assertEqual(size, 969)

    def test_a_longer_but_still_plausible_path_goes_over(self):
        # Demonstrates the cliff rather than asserting a fixed number: extend the same document's
        # path by one more directory level and the sidecar exceeds the cap.
        over = len(
            sidecar(
                "company/platform/core-services/identity/auth-platform",
                "documentation/operations/runbooks/incidents/authentication/severity-one/"
                "token-audience-mismatch-auth-4031-diagnosis-and-escalation.md",
                "Token Audience Mismatch (AUTH-4031): Diagnosis, Mitigation and Escalation Runbook",
            )
        )
        self.assertGreater(over, CAP_BYTES)

    def test_the_seeded_corpus_fits_with_room(self):
        # The seed is what a dev deploy indexes. Its longest sidecar is well inside the cap, which
        # is why this risk cannot be found by deploying the sample corpus.
        import glob
        import json
        import pathlib

        root = pathlib.Path(__file__).resolve().parents[2] / "sample-corpus"
        sizes = []
        for f in glob.glob(str(root / "**" / "*.metadata.json"), recursive=True):
            raw = pathlib.Path(f).read_bytes()
            sizes.append(len(raw))
            self.assertLessEqual(len(json.loads(raw)["metadataAttributes"]), CAP_KEYS)
        self.assertTrue(sizes, "no seeded sidecars found")
        self.assertLess(max(sizes), CAP_BYTES)


if __name__ == "__main__":
    unittest.main()
