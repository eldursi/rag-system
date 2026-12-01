# 09 — `common/metadata.py` owns the Metadata file; the engine checks every document

Status: ready-for-agent
Blocked by: 08
Spec: ../spec.md (Rules, Verification)

## What to build
- Move these from `engine.py` into `metadata.py`:
  - `METADATA_MAX_BYTES` and `METADATA_MAX_KEYS`
  - `check_metadata_cap`, renamed `check_budget`
  - `mark_deprecated(text) -> text`, which replaces the JSON handling in `_mark_deprecated`
  - `fit(attributes, list_key)`, which drops list items until the file fits both limits
- GitLab `content.py:162-176` uses `fit`.
- The engine also enforces the 1 MB body limit (`MAX_DOCUMENT_BYTES`) for every Source, next to the metadata check.
- Malformed metadata JSON becomes a typed hold-back, not a batch abort (a Codex finding).
- **Tests:**
  - Byte-identical metadata output for the existing fixtures (`test_metadata_size_budget`, `test_metadata_identifiers`, `test_document_metadata_contract`).
  - New tests: a key-count overflow trims identifiers; a malformed metadata file is held back; a body over 1 MB from any adapter is held back.

## Done when
- The new tests above fail first for the intended reason, then pass.
- The 4 green-checkpoint commands exit 0; counts only rise, except tests replaced at the new interface.
- Infra tickets: the template-equality diff (spec Verification 3) shows no resource or logical-ID change beyond the ones named here.
- A `docs/decision-log.md` entry records the change.

## Comments
