# 44 — Confluence conversion keeps tables, code and links

Status: done
Blocked by: 27
Plan row: R26 (accuracy)
Spec: ../spec.md

## What to build
The Confluence page-to-text conversion loses content: table cells run together (`payments-api` + `8443` → `payments-api8443`), code-macro bodies (CDATA in `ac:plain-text-body`) are dropped, and link URLs are lost. Convert storage format to Markdown instead: headings as `#` levels, tables as Markdown tables, code macros as fenced code blocks with their language, links as `[text](url)`, lists as lists. Macros: code macros become fenced blocks; `expand`, panel/info/note/warning become their body text under a short label; include/excerpt-include, Jira, user mention, status and attachment macros become a deterministic placeholder such as `[jira: PAY-123]` or `[include: Page title]`, because their content is not in the page body. Internal links (`ac:link` with `ri:page`) carry a title, not a URL: render them as `[title](<page URL built from the space and title or page id>)` and add a fixture. No macro body is dropped silently; an unknown macro becomes `[macro: name]` plus its plain-text body. Unchanged pages must convert to identical bytes, so no spurious re-embedding.

## Done when
- [x] Fixture tests: an internal page link renders with a resolvable URL; a table keeps cell boundaries; a code macro keeps its body in a fenced block; a link keeps its URL; headings keep their level; each listed macro type and an unknown macro convert to their defined text.
- [x] Conversion is deterministic (same input, same bytes) (test).
- [x] The re-index this causes is recorded as expected (one-time change of every Confluence object).
- [x] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Ingestion (Confluence adapter unit tests).

## Notes
Headings in Markdown also let structure-aware chunking (ticket 17) cover Confluence later.

## Comments
- 2026-11-18 (implementer, D-62): new `ingestion/confluence_export/storage_markdown.py` (stdlib
  `HTMLParser` tree + Markdown renderer); `content.page_text` calls it. 34 new tests in
  `ingestion/tests/test_confluence_markdown.py` (one fixture per construct and macro, a pinned-bytes
  determinism test, a byte-identity test through `ConfluenceAdapter.fetch`). The one-time re-index
  of every Confluence page is recorded in D-62. Additions beyond the ticket: `tip` gets the panel
  label, task lists render as `- [ ]`/`- [x]`, `ac:link` to a space renders as a link. Internal
  page URLs use `/wiki/display/<SPACE>/<Title>` (or `viewpage.action?pageId=`), marked `[VERIFY]`.
  Checks: `pnpm run check` exit 0 (69 files, 559 passed + 1 todo); ingestion 238 OK (204 on this
  base + 34 new); `mkdocs build --strict` exit 0.
