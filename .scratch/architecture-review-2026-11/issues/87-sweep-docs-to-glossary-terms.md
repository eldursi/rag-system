# 87 — Sweep the docs to the glossary terms

Status: ready-for-agent
Blocked by: none
Plan row: none (owner decisions D-212, D-213, D-215, D-216 and D-217, 2026-11-30)
Spec: ../spec.md

## Problem
`GLOSSARY.md` changed many terms (D-212). Live docs still use the old words.

## Replace (live docs only; skip `docs/archive/`, ADR bodies, the decision log and `.claude/`)
| Old | New |
|---|---|
| S3 evidence spine, spine, corpus spine, S3 spine | Corpus bucket |
| "evidence" for files in S3 | Corpus or documents (Evidence = Passages behind 1 Answer) |
| Four planes, plane, Target stacks | Ingestion and Answering (the 2 parts) |
| pilot, trial, experimental trial | MVP |
| Launch gate, Gate 2, general use, general-use gate, endorsed, gate before org-wide rollout (NFR-QUAL-09) | remove: there is 1 release (D-213); rename "Launch gate: proof before trial traffic" in `docs/manual-cdk-deployment.md` to checks before access opens |
| Surface, chat app | chat UI |
| Reservation, daily query budget, daily query cap | Daily question cap |
| Incremental Sync, sync run | Sync |
| Hold | Source lock (take, release) |
| Answer lane, lane, tier | remove, or "the answer path" |
| query (the colleague's) | Question; keep `POST /query` and the query Lambda |
| kill switch, emergency stop | Spend stop |
| circuit breaker, breaker | Budget watcher |
| urgent withdrawal pause, operator pause, freshness pause, freshness gate | Content pause |
| tombstone | Removal marker |
| Source Watermark, watermark | Last complete sync |
| quarantine | Held-back document |
| pacer | Rate limit |
| scope, scopes | project or space |
| answerability judge | Non-answer check |
| golden set / Eval Harness / bar / judge (bare) / smoke test | Evaluation set / Evaluation / Pass mark / Eval judge / Quick check |
| port, adapter, seam, composition root, fitness test, one-way door, blast radius | interface, AWS implementation, (drop), wiring file, architecture test, "cannot change in place", "what it affects" |
| fails soft, fails closed, fail open, degraded | say the concrete result (D-215) |
| user, colleague, client, caller (for the person asking) | User; "caller" only for software (D-217) |
| owner (meaning the person who approves a project or space), source owner | Content owner |
| the human (for AWS admin steps) | Administrator |
| execution, sync run (for 1 start of a Sync machine) | Run |
| proxy, proxy secret | Backstage backend, shared secret (D-216) |
| retrieval trace, TraceEvent, trace (bare) | steps in the Audit record; keep Trace id |
| edge, preflight, model residency, doctor, sealed token, drift | API entry, pre-deploy checks, model Region check, toolchain check, encrypted session id, say what differs |

Where a code name has not been renamed yet (tickets 85, 89 to 92), keep the code name in backticks and use
the plain word in the sentence.

Also code comments in `src/`, `infra/`, `ingestion/` that use "spine" or "evidence" for S3 files.

## Done when
- [ ] Each old word in the table has 0 hits in live docs, or each hit left is listed with its reason in the decision-log entry.
- [ ] `mkdocs build --strict` exits 0; the Mermaid lint passes.

## Comments
