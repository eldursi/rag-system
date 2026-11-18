# 44 — Confluence conversion keeps tables, code and links

Status: ready-for-agent
Blocked by: 27
Plan row: R26 (accuracy)
Spec: ../spec.md

## What to build
The Confluence page-to-text conversion loses content: table cells run together (`payments-api` + `8443` → `payments-api8443`), code-macro bodies (CDATA in `ac:plain-text-body`) are dropped, and link URLs are lost. Convert storage format to Markdown instead: headings as `#` levels, tables as Markdown tables, code macros as fenced code blocks with their language, links as `[text](url)`, lists as lists. Macros: code macros become fenced blocks; `expand`, panel/info/note/warning become their body text under a short label; include/excerpt-include, Jira, user mention, status and attachment macros become a deterministic placeholder such as `[jira: PAY-123]` or `[include: Page title]`, because their content is not in the page body. Internal links (`ac:link` with `ri:page`) carry a title, not a URL: render them as `[title](<page URL built from the space and title or page id>)` and add a fixture. No macro body is dropped silently; an unknown macro becomes `[macro: name]` plus its plain-text body. Unchanged pages must convert to identical bytes, so no spurious re-embedding.

## Done when
- [ ] Fixture tests: an internal page link renders with a resolvable URL; a table keeps cell boundaries; a code macro keeps its body in a fenced block; a link keeps its URL; headings keep their level; each listed macro type and an unknown macro convert to their defined text.
- [ ] Conversion is deterministic (same input, same bytes) (test).
- [ ] The re-index this causes is recorded as expected (one-time change of every Confluence object).
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Ingestion (Confluence adapter unit tests).

## Notes
Headings in Markdown also let structure-aware chunking (ticket 17) cover Confluence later.

## Comments
