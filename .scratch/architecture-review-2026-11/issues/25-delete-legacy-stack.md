# 25 — Delete the legacy stack after the cutover decision

Status: ready-for-human
Blocked by: 24
Plan row: R17 (later)
Spec: ../spec.md

## What to build
After the owner's written cutover decision, delete the legacy stack, the Managed Knowledge Base custom resource, the legacy retrieval adapter, the agentic config and the engine switch, with their invariants and fitness tests.

## Done when
- [ ] Owner's written go/no-go recorded.
- [ ] Only the two target stacks synthesize.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Infrastructure + query behaviour.

## Comments
