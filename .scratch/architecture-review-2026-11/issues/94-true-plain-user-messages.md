# 94 — User-facing messages that are true and plain

Status: ready-for-agent
Blocked by: none
Plan row: none (owner decision D-218, 2026-11-30)
Spec: ../spec.md

## Problem
Some texts that Users see are wrong or use jargon (D-218):
- Content pause: "Answering is paused while the document index is being updated." Wrong: index updates never pause answering.
- Spend stop: "This service has been paused by an operator". Usually wrong: the Budget watcher sets it.
- "A proxy in front of the docs service refused this request", "the indexed corpus", "a grounded answer": jargon.

## New texts (owner-approved, D-218)
| Case | Title | Text |
|---|---|---|
| Spend stop (429 `cost/kill-switch`) | Paused: spending limit | Ask the docs has reached its spending limit and is not answering right now. |
| Content pause (503 `freshness/paused`) | Paused for a content fix | Ask the docs is paused while a page is removed. Please try again later. |
| Shared-secret refusal (403 `request/forbidden`) | Access refused | Ask the docs refused this request. If you use Backstage, sign in again. |
| Refusal (`REFUSAL_TEXT`) | — | I couldn't find an answer to this in the docs. |

Also replace "indexed corpus" in the "Outside what I can answer" text with plain words, in the same style.

## Where
`src/modules/answering/answer-policy.ts` (`REFUSAL_TEXT`), `src/modules/serving/handler.ts`,
`frontend/packages/rag-chat-core/src/{errors,answer-view,types}.ts`, `frontend/packages/backstage-plugin-rag/src/components/RagPage/RagPage.tsx`,
their tests, `frontend/packages/backstage-plugin-rag/README.md`, `docs/RUNBOOK.md` (error table), `docs/04_domain_model.md` (R1).
Rebuild the `dist/` folders the way the frontend README says. Ticket 89 later renames the error codes; this ticket changes only texts.

## Done when
- [ ] No user-facing text contains "proxy", "corpus", "grounded" or "index is being updated".
- [ ] Green checkpoint and the frontend line pass; Backstage check passes.
- [ ] RUNBOOK error table shows the new texts.

## Comments
