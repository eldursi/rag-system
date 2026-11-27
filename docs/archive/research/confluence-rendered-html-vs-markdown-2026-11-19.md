# Confluence rendered HTML or our Markdown

> **Closed: D-179. The exporter uses `body-format=export_view`.** This page is an archived record.

We read every source below on 2026-11-19, at repo HEAD `8ae8952`.

**Verdict: switch to `body-format=export_view`, behind 1 gate.** We found no proven blocker.
The switch deletes about 560 lines (the converter and its 34 tests). Confluence returns no Markdown, so the only
"no converter" route is HTML. The gate is a 20-page live check of 3 unproven points: Bedrock keeps table cells
and code line breaks from HTML, the export noise is small, and 2 reads of 1 page give the same bytes.
The switch is cheap now: dev has never indexed a Confluence page, and the eval set has no Confluence case.

Terms used on this page:

- **Storage format** is the XHTML that Confluence saves. Macros are unexpanded tags such as `<ac:structured-macro>`.
- **`export_view`** is HTML that Confluence renders on the server for export. Macros are expanded and links are absolute.
- **Default parser** is the Bedrock Knowledge Base parser that you get when the data source has no `parsingConfiguration`.

## 1. Native formats Confluence returns

**Confluence Cloud returns no Markdown through its REST API.** We checked both official OpenAPI specs.

| Source | Values | Markdown? |
|---|---|---|
| v2 `GET /pages/{id}`, parameter `body-format` (schema `PrimaryBodyRepresentationSingle`) | `storage`, `atlas_doc_format`, `view`, `export_view`, `anonymous_export_view`, `styled_view`, `editor` | No |
| v2 bulk page listings (schema `PrimaryBodyRepresentation`) | `storage`, `atlas_doc_format` | No |
| v1 `ContentBody.representation` (`expand=body.*`) | `view`, `export_view`, `styled_view`, `storage`, `editor`, `editor2`, `anonymous_export_view`, `wiki`, `atlas_doc_format`, `raw` | No. `wiki` is the old wiki markup, not Markdown. |
| v1 `POST /wiki/rest/api/contentbody/convert/async/{to}` | `to` enum: `export_view` only | No |
| v1 macro convert `.../macro/id/{macroId}/convert/{to}` | `export_view`, `view`, `styled_view` | No |

A text search for "markdown" in the v2 spec returns 0 hits. In the v1 spec, it also returns 0 hits.

Other Atlassian routes:

- **Atlassian Rovo MCP server.** Its official tool list names `getConfluenceContent` ("Read any Confluence content such as page, blog, live doc ...") and
  `resolveConfluenceContentMacros` ("per-macro HTML as displayed in Confluence web"). The page states no body format.
  Third-party pages say a `contentFormat` of `markdown`, `html` or `adf` exists. We could not confirm this in an Atlassian source `[VERIFY]`.
  The server is for AI clients over MCP. A Lambda would need an MCP client, so it adds code and a dependency (rule 11).
- **Word and PDF export.** These are UI actions and app (Scroll, K15t) features. The official REST specs have no export-to-Markdown route.

Live check: **not run.** The dev Confluence source is a placeholder (see section 9). So we have no HTTP status
or first 300 characters per value. The 20-page test in section 10 records them.

## 2. What the page read gives us

`GET /wiki/api/v2/pages/{id}` returns the same page fields for every `body-format` (schema `PageSingle`):
`id`, `status`, `title`, `spaceId`, `parentId`, `parentType`, `position`, `authorId`, `ownerId`, `lastOwnerId`,
`createdAt`, `version` (`number`, `createdAt`, `authorId`, `message`, `minorEdit`), `body`, `_links`, and
`labels` with `include-labels=true`. So the switch keeps every field that the metadata file uses today:
title, version, `version.createdAt`, labels (`deprecated`), `parentId` and `_links.base` + `_links.webui`.

What each body format is, from the spec and the bug reports in section 12:

| Format | What it is | Fit for Bedrock |
|---|---|---|
| `storage` | Saved XHTML. Macros unexpanded, CDATA code bodies, `ri:` link targets. | Needs our converter (today). |
| `atlas_doc_format` | ADF, a JSON tree. | Bedrock does not parse JSON. Needs a converter. |
| `view` | HTML for the web page. | Works, but CONFCLOUD-85125 says it "adds a lot of extra content". |
| `export_view` | HTML for export, rendered on the server. Absolute URLs. | **Best fit.** |
| `anonymous_export_view` | `export_view` as an anonymous user would see it. | Not for us: an employee-only site renders included content as hidden `[VERIFY]`. |
| `styled_view` | HTML with inline CSS. | More bytes, no gain. |
| `editor` | The editor's internal form. | Not for indexing. |

## 3. Recommended format

Use `export_view`. It is the format Atlassian builds for export: macros render on the server, and links are absolute.
Store it as `.html` and keep the default parser.

Do not add a `parsingConfiguration`. Three reasons:

1. The foundation-model and Data Automation parsers handle `.pdf`, `.jpeg` and `.png`. The default parser still handles `.html`.
2. In CloudFormation, `ParsingConfiguration` has "Update requires: Replacement". That is the D-22 one-way door.
3. It costs money per token or per page. The default parser "doesn't incur any usage charges".

## 4. Comparison

| Case | Today: storage to Markdown (`storage_markdown.py`) | `export_view` + Bedrock default parser |
|---|---|---|
| Tables | Markdown table, cells kept (D-62 fix). | HTML `<table>`. AWS says content "converted from HTML" is processed as Markdown, with whole-table context. Cell handling not documented `[VERIFY]`. |
| Code macro | Fenced block with language. | `<pre class="syntaxhighlighter-pre" data-syntaxhighlighter-params="brush: java; ...">`. Line breaks after parsing not documented `[VERIFY]`. |
| Panels (info, note, warning) | `Info: title` then body. | Rendered `div` with title and body. Label word may be lost `[VERIFY]`. |
| Jira macro | `[jira: PAY-123]`. | Rendered link. A 2022 post shows a `Getting issue details...` placeholder span `[VERIFY]`. Status text can go stale. |
| Include, excerpt-include | `[excerpt-include: On-call rota]`. No content. | **Gain:** the included text renders inline. It goes stale until the page itself changes. |
| User mention | `[user: 5b10ac8d...]` (account id). | Display name. This adds employee names to the corpus (see risk 7). |
| Internal link | `/wiki/display/ENG/Runbook`, an unproven URL (D-62 `[VERIFY]`). | **Gain:** the real absolute URL. |
| Images | `[image: arch.png]` marker. | `<img>`. The default parser "only outputs text", so the marker is likely lost `[VERIFY]`. |
| Client-side macros (TOC, children) | `[macro: toc]`. | Can come back empty: a TOC came back empty through convert until `contentIdContext` was set. The page read has the page context, so it should render `[VERIFY]`. |
| Our code | 336 lines + 226 lines of tests. | About 10 changed lines (section 8). |

Our converter's real output for a test input (run on 2026-11-19):

~~~markdown
## Ports

| Service | Port |
| --- | --- |
| payments-api | 8443 |

```bash
kubectl rollout restart deploy/payments-api
```

[jira: PAY-123] [excerpt-include: On-call rota]

Owner: [user: 5b10ac8d82e05b22cc7d4ef5], see [Runbook](https://acme.atlassian.net/wiki/display/ENG/Runbook).

[image: arch.png]
~~~

We have no real `export_view` sample for the same page. Section 10 gets one.

## 5. How Bedrock parses `.html`

Facts from the AWS docs:

- `.html` (UTF-8) is a supported format. The file limit is 50 MB.
- The default parser "only parses text in text files, including .txt, .md, .html ...". It costs nothing.
- AWS treats "a `.md` file, content parsed by an advanced or foundation model parser, or content converted from HTML" the same way.
  With a table on the page, retrieval can return the whole table (up to 10,000 characters) in place of the matched chunk.
  This counts toward the S3 Vectors metadata size. `AMAZON_BEDROCK_TEXT` and `AMAZON_BEDROCK_METADATA` are already non-filterable in our index.
- With fixed-size chunking, for parsed content "converted from HTML", "the chunker respects logical document boundaries (such as pages or sections)".
- AWS does not document which tags survive. It does not say if `<pre>` keeps line breaks, if link URLs stay, or if `class` noise is stripped `[VERIFY]`.

Our data source, read live with `GetDataSource` (KB `V6FGDQ4WNO`, data source `WCWWPSFPUH`):
`chunkingStrategy: FIXED_SIZE`, `maxTokens: 512`, `overlapPercentage: 20`, no `parsingConfiguration`, prefix `confluence/`.
It matches `infra/constructs/s3-vectors-kb-construct.ts`.

**One-way doors: none touched.** A new file extension changes no chunking, parsing, index or `nonFilterableMetadataKeys` setting.
The metadata file keeps the same keys, so the 1 KB metadata budget (D-25, D-44) does not change.

## 6. Determinism (invariant I1)

The exporter reads a page body only when the version, parent, title or `deprecated` label changed (`adapter.py`, D-77, D-101).
So byte drift between reads cannot cause a rewrite on its own. The SHA gate matters only for pages fetched again for another reason.
Those are a title or parent move, a label flip, an old-format state, or a full re-index.

What can change per request in `export_view`:

- Rendered Jira status and summary, included pages, page-properties reports and child lists. They change when other content changes.
- Image URLs. We expect `?version=N&modificationDate=...` parameters, stable per attachment version `[VERIFY]`.
- Tokens or per-user parts. We found no report of CSRF tokens in `export_view` `[VERIFY]`.

Effect: drift gives spurious rewrites in rare cases, not a broken I1. The real cost is staleness.
Rendered content from other pages stays old until the page itself gets a new version.

## 7. Blockers, ranked

None is proven. Each one is a check in the live test.

1. **Bedrock HTML parsing is not documented per tag.** If the default parser joins table cells or drops `<pre>` line breaks, we get back the D-62 defects. Check: retrieve chunks for 5 table pages and 5 code pages.
2. **Export noise and bugs.** Known Cloud bugs: a malformed `<table` tag in the Content Report Table macro (CONFCLOUD-85125); card-style text for inline PDFs in page properties (CONFCLOUD-83808); the text "We've encountered an issue exporting this macro" for some Forge macros (CONFCLOUD-85030); a possible `Getting issue details...` Jira placeholder. Check: grep the 20 bodies for these strings.
3. **Slow renders.** "Very slow when the content contains lots of Jira Legacy macros" (CONFCLOUD-83115). The v1 API caps `limit` at 25 when `export_view` is expanded. A slow page eats the run budget (D-96). Check: time each read.
4. **Byte stability.** Check: read each page twice, 1 minute apart, and compare SHA-256.
5. **Size.** Rendered HTML is larger than storage. The exporter quarantines bodies over 1 MB (D-61). Check: compare body sizes.
6. **Lost image markers.** The answer can no longer say "a diagram is here". Check: look at chunks for 3 pages with images.
7. **Employee names.** Mentions become display names. Names are not masked in answers (D-118). Update `docs/system/data-flow-inventory.md` if we switch.

## 8. Smallest change plan

No code changes in this task. The plan, for a builder ticket:

1. `confluence_client.read_page`: `body-format=export_view`; read `item["body"]["export_view"]["value"]`. Update the module docstring.
2. `content.page_text`: wrap the body in a fixed document: `<!DOCTYPE html><html><head><meta charset="utf-8"><title>…</title></head><body><h1>…</h1>…</body></html>`, title HTML-escaped. `page_key`: `.md` becomes `.html`.
3. `common/engine.py` `content_type_for`: add `.html` to `text/html; charset=utf-8`. Today it raises for any key that is not `.md` or `.json`.
4. Delete `ingestion/confluence_export/storage_markdown.py` (336 lines).
5. Delete `ingestion/tests/test_confluence_markdown.py` (226 lines, 34 tests). Keep its 2 `Determinism` tests: move them to `test_confluence_sync.py`.
6. `ingestion/tests/test_confluence_sync.py`: keys `confluence/ENG/1.md` become `.html`. Add 1 test for the wrapper and 1 for the escaped title.
7. Docs: a new decision-log entry that supersedes D-62; `ingestion/AGENTS.md` line 19; `docs/system/architecture.md`; the data-flow inventory (names).

No change: the metadata file (`deprecated`, `url`, labels, the 1 KB budget), the listing, the state format, infra.
Keys move from `.md` to `.html`, so the engine tombstones each old `.md` key and writes the `.html` one. That is the one-time full re-index.
In dev it is 0 pages. In production it is 0 pages until the first Confluence sync.

## 9. What we checked in the account (read-only)

- Lambda `RagIngestionStack-ConfluenceIngestionExportFn...`: `CONFLUENCE_BASE_URL` is `https://example.atlassian.net`, a placeholder.
- Secret `ConfluenceTokenB1F9B5B2-gltZjIWsYuM1`: `CreatedDate` and `LastChangedDate` are both 2026-11-18T12:27:37Z. No token was ever put in. We did not read the value.
- Corpus bucket: 0 objects under `confluence/` and 0 under `ingestion-state/`.
- Data source `WCWWPSFPUH`: `ListIngestionJobs` returns 0 jobs.
- `eval/golden_set.json`: 0 Confluence cases. Its note says the set must grow to the real corpus.
- `deployment/production.json`: `confluenceSpaces: []`.

So we fetched no real page. We saved no samples under `.claude/reports/confluence-format-compare/`.

## 10. Proposed live test (for owner approval)

Prerequisites, owner actions:

1. A real Confluence site and 1-3 approved spaces.
2. A read-only token in the dev secret, set through `asm-exec`, never pasted into chat.
3. 20 eval questions with expected pages: 5 table, 5 code, 3 include or excerpt, 3 Jira, 4 plain prose.

Steps:

1. A local script, not the Lambda, reads 20 pages in `storage` and `export_view`, twice each. It records HTTP status, read time, bytes and SHA-256. It also reads 1 page in every `body-format` value and records the status and first 300 characters (section 1).
2. Save the bodies and our Markdown under `.claude/reports/confluence-format-compare/` (already git-excluded through `.claude/reports/`).
3. Run A: write the 20 Markdown files to `confluence/`, start 1 ingestion job, run the 20 questions.
4. Run B: replace them with the 20 `.html` files, start 1 ingestion job, run the same 20 questions.
5. Compare hit@k, citations and answers, and read the retrieved chunks for the table and code pages.

Steps 3 and 4 write to dev S3 and start ingestion jobs. They need the owner's yes first.

Cost: about 20 pages x 3,000 tokens x 2 runs = 120,000 embedding tokens, under 0.01 USD.
40 questions on Haiku 4.5 with about 6,000 input tokens each is under 0.50 USD. Total: under 1 USD `[VERIFY]` against the Bedrock price page.
Pass rule: run B is at least as good as run A on hit@k, and no table or code page loses cells or line breaks.

## 11. Sources

AWS:

- Parsing options: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-advanced-parsing.html
- Chunking, tables in parsed content: https://docs.aws.amazon.com/bedrock/latest/userguide/kb-chunking.html
- Supported formats and limits: https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-ds.html
- `ParsingConfiguration` update behaviour: https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-datasource-vectoringestionconfiguration.md

Atlassian:

- v2 OpenAPI spec (`info.version` 2.0.0): https://dac-static.atlassian.com/cloud/confluence/openapi-v2.v3.json
- v1 OpenAPI spec: https://dac-static.atlassian.com/cloud/confluence/swagger.v3.json
- Rovo MCP supported tools: https://support.atlassian.com/atlassian-rovo-mcp-server/docs/supported-tools/
- CONFCLOUD-83808, `export_view` does not match the page: https://jira.atlassian.com/browse/CONFCLOUD-83808
- CONFCLOUD-85030, export error placeholder for Forge macros: https://jira.atlassian.com/browse/CONFCLOUD-85030
- CONFCLOUD-85125, malformed table HTML in `export_view`: https://jira.atlassian.com/browse/CONFCLOUD-85125
- CONFCLOUD-83115, slow `export_view` with Jira Legacy macros: https://jira.atlassian.com/browse/CONFCLOUD-83115
- Code macro `<pre>` in `export_view` (2021): https://community.developer.atlassian.com/t/code-macro-is-not-rendered-when-exporting-by-contentbody-convert-export-view/44430
- TOC empty without `contentIdContext` (2025): https://community.developer.atlassian.com/t/confluence-cloud-contentbody-convert-async-returns-empty-result-for-toc-macro-known-issue/88705
- Jira placeholder span (2022): https://community.developer.atlassian.com/t/confluence-server-rest-api-prevent-macro-expansion-in-content-fetch-using-body-export-view/62550

Third party, unconfirmed: Composio's Atlassian MCP page (`contentFormat` values), https://docs.composio.dev/toolkits/atlassian_mcp.md
