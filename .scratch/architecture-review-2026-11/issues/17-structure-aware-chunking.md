# 17 — Structure-aware chunking with an isolated A/B

Status: ready-for-agent
Blocked by: 13
Plan row: R21
Spec: ../spec.md

## What to build
The GitLab adapter can emit one object per heading section (~300–600 tokens; code blocks and tables kept whole), with the heading path `repo › doc title › H2 › H3` prepended and a Citation URL with the section anchor. Section keys are stable: `<doc key>#<heading-slug>-<ordinal>`. Sections go to a sibling prefix `gitlab-sections/` outside every baseline inclusion prefix, indexed by a second, experimental Knowledge Base with no chunking and its own S3 Vectors index in the existing vector bucket. Indexes created in buckets older than 2026-09-30 default to `CLASSIC`, "including indexes you create in those buckets later", so this waits for ticket 51 to set the bucket default to `ENHANCED`; the mode is asserted with `s3vectors:GetIndex`. Old and new chunks never mix. Compare by pointing the retrieval adapter at either Knowledge Base id. Cutover is ticket 36.

## Done when
- [ ] Unit tests: deterministic sections and keys; unchanged sections are not rewritten.
- [ ] Tombstone test: removing or renaming a heading deletes that section's object and sidecar, and it is never cited again.
- [ ] The experimental Knowledge Base synthesizes with no chunking with its own S3 Vectors index in the existing vector bucket (fitness).
- [ ] The new index's mode (`ENHANCED`) is recorded from `s3vectors:GetIndex`.
- [ ] A/B on the golden set recorded.
- [ ] A test asserts no baseline data source's inclusion prefixes cover `gitlab-sections/`.
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Ingestion (`run_sync` with fakes) + infrastructure + quality.

## Notes
One-way door for the new index settings; watch the 1 KB / 35-key metadata cap. AWS does not recommend hierarchical chunking on S3 Vectors; no chunking with pre-split files is the documented alternative (https://docs.aws.amazon.com/bedrock/latest/userguide/kb-chunking.html).

## Comments
- 2026-11-18 (consistency lint row 1.14): `Blocked by: 27, 12, 13, 51` changed to `Blocked by: 13`. Tickets 27, 12 and 51 are done. Live: 13. Alternatives: keep the line as a record (rejected: AGENTS.md says a ticket is picked when its `Blocked by` tickets are done, so a stale line hides or misstates work), or change Status (rejected: the build state did not change).
