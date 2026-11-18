> **Archived 2026-11-18.** Historical record; it describes the system as it was on its date. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# Implementation plan: shadcn AI query console (S3)

**Status:** proposal, not yet built. Backlog item **S3** in `docs/PROJECT-PLAN.md`. Supersedes the
deferred "shadcn UI" hardening item (docs/10 #4). Nothing here is coded/deployed except this doc.
**Scope:** IN - replace the framework-free static `/query` console (`infra/ui/`) with a shadcn-based
React SPA that renders grounded answers with **citation cards, a distinct refusal/degraded state, and
response-v2 metadata badges**. OUT - token streaming (see §5), multi-turn chat (that's [[S1]]; this
plan keeps single-shot but structures for threads), any change to the `/query` API contract.
**Depends on / touches:** the deployed `/query` REST endpoint + its **response v2** fields
(`lane`, `latencyMs`, `traceId`, `degraded`, `contextUsagePercent`, `refused`, `answer`, `citations[]`
with `title`/`sourceUri`/`modifiedAt`) - the UI is a pure consumer, no backend change.
**New ADR needed?** **Yes, small** - this adds a **React/Vite bundler + CloudFront static hosting**,
which amends ADR-0014's "serving stays framework-free" stance *for the UI layer only* (the answer API
stays framework-free). It also adds a new serving surface (CloudFront), so record the hosting decision.

> Based on a 2026 best-practices review of the shadcn AI-UI ecosystem. Key sources: Vercel **AI
> Elements** (`InlineCitation`/`Sources`/`Response`/`Context`/`Loader`) on the shadcn registry;
> shadcn native chat blocks (`Marker`); assistant-ui `LocalRuntime`. rag-system's own build - no shared
> code with any other project.

## 1. Chosen approach (ranked)
1. **AI Elements components on a Vite React SPA, fed by `fetch` + a small query hook - NOT `useChat`.**
   `useChat` expects an SSE data-stream; our `/query` returns buffered JSON, so we feed the JSON
   straight into AI Elements' *presentational* components. Best fit: `InlineCitation`/`Sources` map
   directly onto our citations, `Context` onto `contextUsagePercent`, `Loader` onto the pending state,
   theming + a11y come from shadcn/Radix tokens. Owning the (trivial, single-shot) state is fine.
2. *Alternative:* **assistant-ui + `LocalRuntime`** - pick only if real multi-turn ([[S1]]) lands
   together; it gives thread/branch/regenerate for the least code, still non-streaming.

## 2. Answer-view layout (maps 1:1 to response v2)
```
[ PromptInput ]  (query box, submit on ⌘/Ctrl-↵)
────────────────────────────────────────────────
Message (assistant)
 ├─ Response          → buffered Markdown of `answer`
 ├─ InlineCitation [1][2] → focusable marker → Source card { title, sourceUri, snippet }
 ├─ Sources (footer)  → all cited passages
 └─ Footer badges: freshness(`modifiedAt`) · `deprecated?` · `lane` · Context(`contextUsagePercent`) · `latencyMs` · `traceId`
── when `refused` or `degraded` ──
Marker (system, visually DISTINCT from an answer bubble): "Couldn't ground this - honest refusal" + `traceId`
```
The refusal/`degraded` surface must **not** look like a normal answer (ADR-0008 honesty shown in the UI).

## 3. Serving / hosting
**Vite static export → private S3 + CloudFront + Origin Access Control**, with a **CloudFront Function**
rewriting SPA routes to `index.html`. eu-west-1, in the existing CDK (a new construct in
`RagRetrievalStack` or a small `RagWebStack`). **No Next.js/server** - an internal answer console needs
no SSR. Self-contained static artifact → respects eu-west-1 (#1) and the IP-allowlist posture (ADR-0009;
the console is already behind the allowlist today - keep that).

## 4. Slices
1. Vite + shadcn + AI Elements scaffold; a `useQuery`-style hook calling `/query` with the idempotency key.
2. Answer view (§2) wired to response v2; refusal/degraded `Marker`; metadata badges; a11y
   (`aria-live` answer region, keyboard-navigable citations, dark-mode tokens matching the docs palette).
3. CDK static-hosting construct (S3+CloudFront+OAC+rewrite); build artifact deployed via `BucketDeployment`.
4. Deploy to dev; extend `npm run smoke` to assert the SPA loads + renders a grounded answer + a refusal.

## 5. Explicitly out of scope
- **Token streaming.** API Gateway **REST cannot stream** - streaming would force moving `/query` to a
  Lambda Function URL (or ALB) with response streaming. Answers are short; defer until time-to-first-token
  actually hurts. All the components degrade gracefully to one buffered message.
- Multi-turn threads ([[S1]]), Next.js/SSR.

## 6. Open questions
- Keep the console behind the same IP allowlist (yes) vs. a separate CloudFront auth - stay with allowlist for MVP.
- One `RagWebStack` vs. folding hosting into `RagRetrievalStack` - lean `RagWebStack` for a clean serving seam.
