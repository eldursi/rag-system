# Features to build today

A running list of features requested for near-term delivery (distinct from the longer-horizon
backlog in `PROJECT-PLAN.md` Epic S). Newest at top. Backend for feedback is already live.

| # | Feature | Status | Notes |
|---|---|---|---|
| 1 | **Report problems with responses** (user can flag a bad answer) | ✅ **BUILT** (backend live + UI in the shared component) | 👍/👎 "Report a problem" → comment → `POST /feedback {traceId, verdict, comment}`. Lives in `@rag/chat-ui` + the Backstage plugin (works identically in both). Backend live + smoke-covered. |
| 2 | **Dual-deployment chat frontend** | ✅ **BUILT** (`frontend/`, code-complete; not yet hosted) | `@rag/chat-core` (headless) + `@rag/chat-ui` (standalone `<RagChat>`) + `apps/standalone` (Vite) + `@internal/plugin-rag` (Backstage). All build + test green. Design: `frontend-chat-architecture-plan.md`. **Remaining:** host the standalone app (RagWebStack: S3+CloudFront) + verify the Backstage plugin in a real Backstage host. |

## Live (dev) URLs
- **Docs site (published):** https://dmrk48kaxes01.cloudfront.net/ (RagDocsStack, CloudFront)
- **`/query` API:** https://zciuki7m21.execute-api.eu-west-1.amazonaws.com/prod/ (RagRetrievalStack, IP-allowlisted)
- **Standalone chat app:** RagWebStack (CloudFront) — deploying; URL in the stack output.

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
