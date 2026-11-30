# 96 — Code follow-ups from the glossary sweep

Status: ready-for-agent
Blocked by: none
Plan row: none (owner answers 2026-11-30, recorded in D-229)
Spec: ../spec.md

## Problem
The docs sweep (ticket 87, D-229) changed only docs and comments. These code and data changes are left.

## Changes
1. **Rename the Backstage proxy fallback value (owner: yes, 2026-11-30).** Our config value
   `rag.transport: 'proxy'` (`frontend/packages/backstage-plugin-rag/src/hooks/useRagClient.ts`,
   `config.d.ts`) gets a plain name. Backstage's own names cannot change: the proxy plugin id in
   `discoveryApi.getBaseUrl('proxy')`, the path `/api/proxy/rag` and the host's `proxy.endpoints` config.
   Pick the new value with the owner; it is a breaking change to the host's `app-config.yaml`. Update the
   plugin README, `docs/RUNBOOK.md` and `docs/system/services.md`, which quote the old value.
2. **User text "The daily query allowance …"** (`messageForError`, `src/modules/serving/handler.ts:104`):
   say "Question", for example "The daily question limit for Ask the docs has been reached. It resets
   tomorrow." Get the exact text approved by the owner (D-218 style). Update the docs that quote it
   (`docs/RUNBOOK.md`, `docs/system/failure-modes.md`, `docs/system/journey-employee.md`).
3. **`eval/pass_marks.json` "note"** says the pass marks "gate a launch (ADR-0002)". There is no launch gate
   (D-213): the note must say the marks measure quality and block no release.
4. **Comments that say "Query pipeline"** in `src/modules/serving/handler.ts` and `src/AGENTS.md`: say
   "answer path" (GLOSSARY.md, Answering, _Avoid_).

## Done when
- [ ] Each change above is made or closed with an owner reason.
- [ ] `pnpm exec vitest run tests/glossary-terms.test.ts` still passes.

## Comments

- 2026-11-30 (chief of staff): `infra/ingestion-stack.ts` managed policy description says "Attach to every operator role". The role is now Owner (D-230). A description change replaces the managed policy, so change it only with that replacement in mind.
