# 90 — Rename the sync words: Removal marker, Last complete sync, Held-back document, Rate limit

Status: ready-for-agent
Blocked by: 85
Plan row: none (owner decision D-215, 2026-11-30)
Spec: ../spec.md

## Problem
The glossary now says **Removal marker** (was tombstone), **Last complete sync** (was Source Watermark),
**Held-back document** (was quarantine), **Rate limit** (was pacer) and "project or space" (was scope) (D-215).
The code still uses the old words. Blocked by 85 because both rename the same ingestion files.

## Where
`grep -rniwE "tombstones?|tombstoned|watermarks?|quarantined?|pacer|scopes?" ingestion infra src contracts tests scripts`

## Care
- Stored data: the Sync State files (`ingestion-state/<source>/state.json`) and the watermark items. Read the
  old field names for 1 release, write the new ones; or migrate in place. Record the choice.
- The API field `index.updatedAt` keeps its name (it is a time, not a watermark).
- Alarm and log event renames (for example `IngestionQuarantineAlarm`) update `docs/RUNBOOK.md` and
  `tests/fitness/alarm-names.fitness.test.ts` together.
- `contracts/sync-protocol.contract.json` (`plan.sources` pacer rate) and its fitness tests change only in names.

## Done when
- [ ] The grep finds only compatibility reads and history notes.
- [ ] A test proves an old `state.json` still loads.
- [ ] Green checkpoint passes; test counts recorded; a decision-log entry.

## Comments
