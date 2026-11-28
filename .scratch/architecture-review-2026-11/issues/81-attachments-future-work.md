# 81 — Future work: index text attachments and diagram source files

Status: needs-info: owner (future work, not this release; owner 2026-11-27: "Attachments stay as future work")
Blocked by: none
Plan row: owner decision 2026-11-27, D-210
Spec: ../spec.md (Corpus, One-way doors)

## What it covers
Index the text attachments of a page (PDF, Word, Excel) and diagram source files (draw.io), not only
the page text. Images and video are out (D-210).

## What is known
- The Bedrock default parser already reads the text of `.pdf`, `.docx` and `.xlsx` files
  ([parsing options](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-advanced-parsing.html)).
  No KB or parser change is needed, so no one-way door (D-22).
- The engine accepts only UTF-8 text up to 1 MB (`readable_text`, `ingestion/common/engine.py`), and
  `content_type_for` writes only `.md`, `.html` and `.json`. Attachments need their own path for
  binary files.
- Each attachment needs a metadata file that points to its parent page (citation `url`), inside the
  1 KB and 35-key budget (D-25, D-44).
- A draw.io file is XML with the box labels and arrows. A parser can turn it into text with no model call.
- This reverses D-71 (attachment capture deleted). `tests/no-attachment-extraction.test.ts` and
  `tests/removed-features.test.ts` keep it out today; the change updates them with the decision.

## Open questions
- [VERIFY] The Confluence v2 attachment API: response fields, download URL and auth
  (`GET /wiki/api/v2/pages/{id}/attachments`, scope `read:attachment:confluence`).
- [VERIFY] How draw.io and Gliffy macros render in `export_view`, and where their source file lives.
- Size and type limits per attachment; versions and Tombstones when an attachment is removed.
- Which GitLab file types join `.md` (D-11).

## Done when
- [ ] The owner moves this ticket to `ready-for-agent` with the scope above confirmed.

## Comments
