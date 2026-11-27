# Decision log archive

Entries from [the decision log](../decision-log.md) that describe only deleted designs.
Each id keeps a 1-line pointer in the main log. The text below is as it was written; do not act on it.

<a id="d-03"></a>
### D-03 🟡 Decided by owner choice, not a measured bake-off (ADR-0017 amends ADR-0015)
A ~30-question side-by-side cutover spot check decides cutover - **not** an accuracy/cost bake-off.
**Conditional on:** the spot check passing; the parked eval harness ([D-19](../decision-log.md#d-19)) still gates org-wide rollout.

<a id="d-06"></a>
### D-06 🟢 Provision the managed KB only via `ManagedKbConstruct` (ADR-0011, invariant 9)
Lambda-backed custom resource (KB + its S3 data source), live-proven shapes. Never inline ad-hoc.
Sync op is `StartIngestionJob`.
*(Superseded 2026-11-18, [D-109](../decision-log.md#d-109): `ManagedKbConstruct` and its custom resource are deleted. Status now ⚪ superseded; the 🟢 above is the status when this entry was written.)*

<a id="d-07"></a>
### D-07 🟢 `maxAgentIteration` always bounded, min 2, use 2–3 (invariant 5)
The agentic runtime call is never unbounded.

<a id="d-12"></a>
### D-12 🟢 Confluence multimodal + BDA extraction built, wired into both engines
Custom Confluence-to-S3 exporter + standalone Bedrock Data Automation attachment extraction. BDA is
**OFF** until a real `bdaProfileArn` is supplied (never invented). The classic Confluence connector
skips multimodal; verify the Managed KB's native connector before relying on it. 🟡
*(Superseded 2026-11-18, [D-71](../decision-log.md#d-71): attachment capture and BDA extraction are deleted. Status now ⚪ superseded; the 🟢 above is the status when this entry was written.)*

<a id="d-15"></a>
### D-15 ⚪ `/query` access = REST API + resource-policy IP allowlist (ADR-0009) *(superseded by [D-48](../decision-log.md#d-48), 2026-11-18)*
No SSO/per-user auth for MVP. Do not use HTTP API + WAF for the IP gate. Real office/VPN CIDRs
required before launch. **Reverses if:** [[S2]] (SSO/authz) is picked up - needs a new ADR.

<a id="d-20"></a>
### D-20 🟢 Adopt a PROJECT-PLAN board + this decision log *(new, 2026-07-28)*
`docs/PROJECT-PLAN.md` is the single source of truth for *progress*; this log is the single source of
truth for *settled choices below the ADR bar*. Per-feature proposals live in `docs/plans/` as
"proposal, not yet built" docs before any code (see the convention there). Inspired by `project-agent`.

<a id="d-62"></a>
### D-62 ⚪ Confluence pages convert to Markdown; one macro policy *(2026-11-18, ticket 44)*
*(2026-11-19: superseded by [D-126](../decision-log.md#d-126). Confluence pages are now stored as rendered HTML, and `storage_markdown.py` is deleted.)*
The Confluence exporter used to flatten storage format to plain text. Table cells ran together
(`payments-api` + `8443` became `payments-api8443`), code-macro bodies (CDATA) were dropped and
link URLs were lost. `ingestion/confluence_export/storage_markdown.py` now converts storage
format to Markdown with the standard library only: `#` heading levels, Markdown tables, fenced
code with its language, `[text](../url)` links and lists. Macro policy: code and noformat become
fenced blocks; expand, info, note, warning, tip and panel become `Label: title` plus the body;
include, excerpt-include, Jira, status, attachment macros and user mentions become a placeholder
such as `[jira: PAY-123]`; any other macro becomes `[macro: name]` plus its body, so no macro body
is dropped silently. An internal page link becomes
`[title](../<wiki>/display/<SPACE>/<Title+With+Plus>)`, or `viewpage.action?pageId=` when the link
carries a page id. `[VERIFY]` that the display URL resolves on the target Confluence Cloud site.
The conversion is deterministic, so an unchanged page keeps identical bytes. **Expected one-time
re-index:** the first sync after this change rewrites and re-embeds every Confluence page once,
because every page body changes format. Later syncs write only real changes ([D-50](../decision-log.md#d-50), invariant I1).
Tests: `ingestion/tests/test_confluence_markdown.py`.
