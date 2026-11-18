> **Archived 2026-11-18.** Historical record; it describes the system as it was on its date. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# Features to build today

A running list of features requested for near-term delivery (distinct from the longer-horizon
backlog in `PROJECT-PLAN.md` Epic S). Newest at top. Backend for feedback is already live.

| # | Feature | Status | Notes |
|---|---|---|---|
| 1 | **Report problems with responses** (user can flag a bad answer) | ✅ **LIVE + verified end-to-end** | 👍/👎 "Report a problem" → comment → `POST /feedback {traceId, verdict, comment}`. Lives in `@rag/chat-ui` + the Backstage plugin (works identically in both). **Browser-verified on the deployed app** (filled "What went wrong?", submitted, got "Thanks - reported"); `npm run smoke` also asserts `POST /feedback` returns 200. |
| 2 | **Dual-deployment chat frontend** | ✅ **BUILT + hosted** (`frontend/`) | `@rag/chat-core` (headless) + `@rag/chat-ui` (standalone `<RagChat>`) + `apps/standalone` (Vite) + `@internal/plugin-rag` (Backstage). All build + test green (18 tests). **Standalone app hosted** on CloudFront (`RagWebStack`, browser-verified: query → grounded answer + citations + report-a-problem). **Backstage plugin packaging fixed 2026-09-23 (D-30):** the shared runtime is now compiled into the tarball, which previously advertised a `file:` dependency that exists only in this repo - so the published package could not have been installed by a host at all. A portability regression runs in CI. **Remaining:** verify the plugin in a real Backstage host. |
| 3 | **Citation freshness date** rendered as "21 Jan 1970" | ✅ **FIXED + deployed** | `modifiedAt` is epoch SECONDS but the frontend passed it to `new Date()` (expects ms). Fixed `×1000` in both `CitationCard` copies + corrected the core type doc. Redeployed `RagWebStack`. |

## Live (dev) URLs
- **Docs site (published):** https://dmrk48kaxes01.cloudfront.net/ (RagDocsStack, CloudFront)
- **`/query` API:** https://zciuki7m21.execute-api.eu-west-1.amazonaws.com/prod/ (RagRetrievalStack, IP-allowlisted)
- **Standalone chat app (published):** https://d2d74m9yuabw9c.cloudfront.net/ (RagWebStack, CloudFront)

## Already delivered today (context)
- `/feedback` capture endpoint + DynamoDB store (eval harvesting) - live-verified, smoke-covered.
- R1 answerability judge (deterministic refusal) - live-verified.
- KB ingestion observability logs + failure alarm - live-verified.
- Native query decomposition (R2) wired (default off).
- S3 Vectors metadata-cap doc correction (D-25).
- AWS-icon architecture diagram + docs restructure.

## Definition of done (per feature)
- Green through `npm run check` + relevant live verification.
- Committed on `feat/pre-gate-implementation` with the feature's own commit.
- Docs/board updated; the report-problem path exercised end-to-end.
