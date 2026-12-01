# 08 — Pure checkpoint planner

Status: ready-for-agent
Blocked by: 07
Spec: ../spec.md (Rules, Verification)

## What to build
- Split `_Run.checkpoint` (`engine.py:709-763`) into 2 pure functions around the I/O:
  - `plan_checkpoint(prior, documents, changes, unread, pending, held_back, superseded) → (SyncPlan, seen, withdraw_keys)`. It owns the seen rules.
  - `finish_state(plan, prior, seen, withdrawn_shas, held_back, stale, changes.cursors, prior_cursors, held) → SyncState`. It returns the full next state: entries, withdrawn entries, held-back, stale and cursors (it absorbs `_cursors`).
- `_Run` then does only the writes, deletes and `_mark_deprecated` reads.
- **Tests:**
  - Rewrite `test_plan_sync.py` (19 tests) against `plan_checkpoint` and `finish_state`.
  - Add cases for the seen rules (held-back in a stale scope, unread keys, pending keys) and the cursor rule.
  - **Golden-state test:** before the change, record `encode_state` bytes from a run over the existing fixtures. These cover a mid-scope recovery, a withdrawn document and a stale scope. The bytes must be identical after the change.
  - `test_checkpoint.py` and `test_withdrawn_content.py` pass.

## Done when
- The new tests above fail first for the intended reason, then pass.
- The 4 green-checkpoint commands exit 0; counts only rise, except tests replaced at the new interface.
- Infra tickets: the template-equality diff (spec Verification 3) shows no resource or logical-ID change beyond the ones named here.
- A `docs/decision-log.md` entry records the change.

## Comments
