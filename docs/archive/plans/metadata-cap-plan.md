> **Archived 2026-11-18.** Historical record; it describes the system as it was on its date. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# Implementation plan: bounding the metadata file against the 1 KB metadata cap

**Status: option A BUILT (2026-09-24, [D-44](../../decision-log.md#d-44)); option B still open.**
`repo` and `path` no longer reach the metadata file. Measured result: envelope 597 → 491, the realistic
enterprise document 969 → **717 (95% → 70%)**, and the deeper path that exceeded the cap 1045 →
**755**. `path` is now charged once rather than twice. The numbers in §1 below are the *pre-fix*
measurements, kept because they are the reason the change was made; the post-fix figures are pinned
in `ingestion/tests/test_metadata file_size_budget.py`. **Option B (skip-and-report) remains unbuilt and
is still the only real bound** — a long enough path still tips over, and the blast radius when it
does is unchanged.
**Scope:** IN — what the GitLab exporter does when a document's metadata file would exceed the Bedrock-KB
metadata cap. OUT — the Confluence and attachment metadata files (same builder family, same fix shape,
but they are behind `captureAttachments: false` and the unexercised Confluence path); OUT — any
change to the cap itself, the chunking, or the retrieval filter.

> **Scope correction (2026-09-27): "the unexercised Confluence path" is no longer true.** The
> production deploy gate refuses until **both** `gitlabProjects` and `confluenceSpaces` are
> configured (`assertDeployableProductionConfig`), so a production deploy exercises the Confluence
> page builder on day one. That premise changed elsewhere and nothing re-examined this deferral.
>
> **Measured before acting, and the expectation was wrong.** Confluence carries eight keys to
> GitLab's six, so it looked like the tighter case; it is the looser one — envelope **419** bytes
> against GitLab's 491, a realistic page **653** against 717, because `space`/`page_id`/`version`
> are short while GitLab spends 40 bytes on a commit SHA.
>
> So the **fix** stays out of scope (there is nothing to fix), but the **guard** no longer is:
> `ingestion/tests/test_metadata file_size_budget.py` now pins the Confluence envelope and asserts a
> realistic page and a long-titled one stay under the cap, mutation-checked by adding a plausible
> `breadcrumb` field. Attachments remain genuinely out of scope — `captureAttachments` is `false`
> in the production config and the gate enforces it, so that premise still holds.
**Depends on / touches:** [D-25](../../decision-log.md#d-25) as amended (the binding cap),
[ADR-0010](../../adr/0010-index-only-employee-readable-corpus.md) (indexing only approved content), the F3 completeness contract,
`ingestion/gitlab_export/content.py`, `ingestion/gitlab_export/manifest.py`.
**New ADR needed?** **Probably yes for option B** — silently omitting an approved document is an
ADR-0010-adjacent choice. Options A and C are below the ADR bar and would be `D-#` entries.

---

## 1. The problem

A Bedrock Knowledge Base **on** S3 Vectors allows **1 KB of custom metadata and 35 keys per
vector**, and AWS states that if metadata exceeds these limits *"the ingestion job will throw an
exception"*. Nothing in this repository bounds the metadata file: `build_metadata` writes `repo`, `path`,
`commit`, `url` and `title` verbatim.

Measured against the real builder (`ingestion/tests/test_metadata file_size_budget.py`):

| | bytes | % of 1024 |
|---|---|---|
| envelope, before any content | 530 | 52% |
| a seed-corpus document | 642 | 63% |
| a realistic enterprise document | **969** | **94%** |
| the same document, one directory level deeper | over | — |

Two multipliers make this tighter than it looks:

- **`path` is charged twice** — once as its own attribute, and again inside `url`.
- **A front-matter date costs 67 bytes.** `modified_at` only appears when a document carries one,
  and freshness (slice 5) plus in-context dates (slice 6) both want every document dated. The
  feature that improves answers is what spends the headroom.

### Why the existing safeguards do not catch it

This is not the failure F3 handles. F3 reports documents the exporter **could not read**; an
oversized metadata file reads and writes *successfully*. S3 accepts it. Bedrock rejects it later, at
`StartIngestionJob`.

So the blast radius is the whole source: the ingestion job fails, the completeness gate has already
judged the export complete, the watermark is withheld, and after 28 hours the freshness gate closes
answering entirely. **One badly-named file stops the service**, and the seed corpus cannot surface
it because its paths are short.

## 2. Options

### A. Stop writing attributes nothing reads (measured — this is the strong option)

The metadata file writes eight attributes. The serving path reads **three** — `meta.title`, `meta.url`,
`meta.modified_at` — plus `deprecated` as the filter key. `source`, `repo`, `path` and `commit`
have **no consumer at query time at all**.

Measured on the realistic document above:

| dropped | saving | realistic case becomes |
|---|---|---|
| `path` | 147 B | 80% |
| `repo` | 105 B | 84% |
| `commit` | 94 B | 85% |
| `source` | 60 B | 88% |
| **all four** | **406 B** | **54%** |

And `repo` + `path` are not merely unread — they are **duplicated**. The client builds
`url = {web_url}/-/blob/{ref}/{path}`, and `web_url` embeds the repo, so both are already inside a
field that *is* consumed. Dropping just those two is **252 bytes** of pure redundancy removed,
taking the realistic case from 94% to **69%**, with nothing to reconstruct and no consumer to
change.

- **For:** every approved document still indexes; no citation changes; no truncation; the two
  biggest savings are literal duplication.
- **Against, and these are real:** `commit` is **not** reliably derivable — the url uses `ref`,
  which may be a branch name rather than the SHA the content was read at, so it is genuine
  provenance. And `source` is the natural key for a future *filter by source* (GitLab vs
  Confluence); dropping it forecloses that until it is written back.
- **Net:** removing `repo` + `path` is close to free. Removing `commit` and `source` trades
  debuggability and a future filter for another 154 bytes — decide that separately.

### B. Skip the document, report it like F3 (bounded blast radius)

Detect the over-cap metadata file in `plan_sync`, exclude the document, add its key to the
incomplete/unwritten report, and let the existing gate withhold the watermark.

- **For:** matches the established house pattern exactly — index what you can, report what you
  cannot, withhold the watermark. One document's problem stays one document's problem.
- **Against:** **an approved document silently does not appear in the corpus.** Under ADR-0010 the
  approved set is the contract; quietly shrinking it is the kind of thing that wants an ADR and an
  alarm, not just a log line. Also: the document stays missing until someone renames the file.

### C. Truncate `title` only

`title` is the one attribute nothing routes or filters on — it is display text in a citation.

- **For:** smallest change; every document still indexes; no citation breaks, only a shortened
  label.
- **Against:** truncation is silent by default and would need to be visible in the metadata file; and it
  only helps when `title` is the long field, which is not the case for a deep path.

## 3. Recommendation

I wrote "A only if measured", then measured it, and it changes the answer.

**A first — specifically, drop `repo` and `path`. ✅ Done 2026-09-24 (D-44).** They are 252 bytes of data already present
inside `url`, read by nothing, and removing them takes the realistic case from 94% to 69%. No
document is omitted, no citation changes, nothing needs reconstructing. That is the cheapest 25
points of headroom available and it should not wait on a design discussion.

**Then B, with an alarm.** Headroom is not a bound: a long enough path still tips over, and the
current behaviour when it does is that the whole source stops indexing. B contains that to one
document, matching the F3 pattern — but because it means an approved document quietly leaves the
corpus, it wants the ADR and an ops alert, not a log line.

**C is a fallback, not a step.** Truncating `title` only helps when `title` is the long field,
which is not the case for a deep path. Prefer it to nothing; prefer A to it.

**Do not drop `commit` or `source` as part of this.** Together they are only 154 bytes, `commit` is
real provenance that the url may not carry, and `source` is the obvious key for a future
filter-by-source. Cheap headroom first; those two on their own merits later.

Whatever is chosen, the guard belongs in `plan_sync`, where the metadata file is built and where the plan
already decides per-document outcomes.

## 4. Explicitly out of scope

- The Confluence and attachment metadata file builders — same family, same shape, but both are behind
  flags that are off, and fixing them without exercising them adds untested code.
- Raising the cap. It is an AWS limit for KB-on-S3-Vectors, not a setting.
- Any change to the deprecation filter, chunking, or `numberOfResults`.

## 5. Open questions

1. ~~Is `source` read anywhere other than the retrieval filter?~~ **Answered: nothing reads it.**
   The only filter key is `deprecated`; the serving path reads `title`, `url` and `modified_at` and
   nothing else. It is still worth keeping for a future filter-by-source — see option A.
2. Should an omitted or truncated document raise an ops alert, or is the withheld watermark
   sufficient signal? The withheld watermark closes answering after 28h — which is loud, but late.
3. Does the real corpus actually contain paths this deep? One `find` over the approved repos
   answers it, and may make this a 10-minute fix rather than a design decision.
