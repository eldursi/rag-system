# 00f — Deployer: configure and deploy dev in the new account

Status: ready-for-human
Blocked by: 14, 17, 21, 31, 39, 42, 56
Plan row: R27 (agent ready)
Spec: ../spec.md

## What to build
This is the deployer's only ticket. It starts after every build ticket is done on the builder machine and pushed. On the new machine, a coding agent with limited scope follows `docs/deploy-dev-from-a-laptop.md` (was `docs/deploy-to-a-new-aws-account.md` until D-117) from a fresh clone to a dev deploy in the new AWS account. It changes configuration only (the files the guide lists as deployer-editable) and never application or infrastructure code; if a code change looks necessary, it stops and reports. Every place where the agent had to guess, ask, or read code becomes a fix on the builder machine.

## Done when
- [ ] Fresh clone of the pushed branch shows the spec, all tickets and the plan (`ls .scratch/architecture-review-2026-11/issues | wc -l` matches the builder machine).
- [ ] Fresh clone → doctor PASS → preflight PASS → deploy → smoke result as documented, each recorded with date and output in the decision log.
- [ ] After the deploy and the activation delay, the `project` cost tag shows Active (activated in the management account if the account is in an Organization).
- [ ] A list of every point where the agent had to guess (empty, or each item turned into a fix or a ticket).
- [ ] Green checkpoint: `pnpm run check`, both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Manual, with the agent.

## Notes
Blocks nothing in the plan; it proves the repo is agent ready. Production go-live (34) stays separate.

## Comments
- 2026-11-18 (consistency lint row 1.10): `Blocked by: 00a, 00b, 00c, 00d, 00e, 01, 03, 04, 05, 06, 07, 09, 10, 11, 12, 14, 15, 16, 17, 18, 20, 21, 22, 24, 26, 27, 28, 29, 30, 31, 32, 37, 38, 39, 40, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52` changed to `Blocked by: 14, 17, 21, 31, 39, 42, 56`. The 40 other listed tickets are done. The live blockers are the 7 open tickets listed. Alternatives: keep the line as a record (rejected: AGENTS.md says a ticket is picked when its `Blocked by` tickets are done, so a stale line hides or misstates work), or change Status (rejected: the build state did not change).
