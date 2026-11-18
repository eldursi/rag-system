# RAG implementation handoff

**Owner:** Hiba Eldursi. **Planning status:** final and explicitly confirmed on 22 September 2026.

**Implementation status (updated 2026-09-23): substantially implemented, locally proven only.** The
slices are on branch `fix/final-review-findings`; `docs/archive/PROJECT-PLAN.md` is the detailed live board.
Read [the current next-agent handoff](docs/archive/NEXT_AGENT_HANDOFF.md) first for the authoritative
end-of-session state, latest commits, validation, remaining work and non-deployment boundary. In
short: the seven findings of the 2026-09-23 final review (F1-F7) are fixed, as are defects found in
those fixes, the post-review controls, durable freshness-heartbeat ordering, and the typed query
deadline. Decisions are recorded as D-27 to D-35.

**Nothing has been deployed.** No AWS call has been made. Every claim below is local-test evidence,
and two gates were themselves repaired during this work (see D-35), so evidence recorded before that
is weaker than it reads. The destination drills remain the acceptance gate.

Baseline originally reviewed: `73a4189`. This file and the repository evidence bundle make the handoff independent of the chat, `/tmp` and the original workstation.

## Read in this order

1. [Current next-agent handoff](docs/archive/NEXT_AGENT_HANDOFF.md): exact current state, validation and remaining work.
2. [AGENTS.md](AGENTS.md) and [CLAUDE.md](CLAUDE.md): repository invariants, one-slice-per-session workflow and validation requirements.
3. [Final improvements plan](docs/archive/plans/final-improvements-plan.md): authoritative scope, evidence E1–E11, AWS/data-flow and dependency diagrams, destination-account checklist, slices P0–P9, acceptance and rollback.
4. [ADR-0002](docs/adr/0002-defer-eval-harness-keep-week-one-smoke-test.md) and [ADR-0007](docs/adr/0007-cost-control-mechanism-query-count-cap.md): read the **2026-09-22 amendments**. Older prose about a small-only pilot or retry idempotency does not override them. Read other ADRs referenced by the slice before changing that boundary.
5. [Decision log D-26](docs/decision-log.md#d-26), [project board](docs/archive/PROJECT-PLAN.md) and [glossary](CONTEXT.md).
6. [Evidence bundle](review-evidence/2026-09-22/README.md), especially the [offline reproductions](review-evidence/2026-09-22/reproductions/README.md). Earlier independent recommendations are historical inputs; the final plan resolves their disagreements.

## Confirmed decisions — do not repeat the owner interview

- Optional **all-employee experimental trial**, through **Backstage from launch**; employee-readable, source-owner-approved corpus only.
- **GitLab Markdown and Confluence page text first.** Attachment capture/BDA and live Jira are deferred. Disabling BDA alone currently leaves attachment downloads active; implement the explicit text-only control.
- **GitLab CI** remains the production deployment venue, with reviewed diff and manual approval. Fresh account uses the two target stacks; do not deploy legacy/optional stacks accidentally.
- Hiba is the sole engineer/operator, with **no deadline, SLA, promised recovery time or out-of-hours response**. Alerts go to Hiba; recovery is tested manual restore/rebuild when available.
- Every fresh guarded generation attempt counts, including retries. Preserve required audit fail-closed behavior. **No durable replay/coalescing subsystem** in this plan.
- **28-hour freshness target. Pause every answering path** when stale/unknown or during urgent withdrawal. The existing generation kill switch is insufficient. Operator withdrawal pause remains latched until verified removal and explicit resume.
- **One month each for audit logs, operational logs and feedback.** Feedback expiry/cleanup must be implemented and verified.
- Calibrated evaluation gates later endorsement for general use, **not experimental trial access**. ADR-0017 legacy cutover remains separate.
- Preserve ports/adapters, typed Results and the AWS-free application core. Fix behavior before structural refactoring. No generic ingestion framework, presenter port, new retrieval engine, SSO/document-ACL subsystem or per-team budget logic.

## First task (SUPERSEDED - kept for provenance)

> P0 is `DONE` and P0b through P8b have progressed; see the board. The original instruction to
> "start with P0" applied to the state at `73a4189` and no longer describes the work in front of
> you. The current first task is the destination session: account prerequisites, then the drills.

## Original first task: P0 evidence baseline

Inspect current `git status` and revision before editing. This handoff was prepared in a dirty worktree containing the planning documents and a pre-existing untracked `.claude/` directory. Preserve them. Planning changes were saved but not committed or pushed by this task; check the current state rather than assuming a clean checkout.

Read the relevant production code, rerun the packaged offline reproductions and map each finding to its production-level regression scenario. E1 (duplicate uncounted work), E3 (corrupt GitLab manifest) and E4 (exact evidence/deprecation) matter to the text trial. E2 (attachment no-text cleanup) remains deferred until attachments are enabled. Add cross-language fixtures for E4 when that slice is implemented; the package contains its review evidence, not a complete automated E4 acceptance test.

Run these from the repository root after installing its declared dependencies:

```sh
python3 review-evidence/2026-09-22/reproductions/ingestion_repros.py .
node --import tsx review-evidence/2026-09-22/reproductions/cost_cap_repro.mjs .
```

The saved outputs demonstrate bugs, not passing acceptance tests. A repaired implementation should change those outcomes. Integrate production-level regressions with the associated fixes; do not leave the shared checkout intentionally failing or weaken architecture fitness tests.

Establish P0b's executing GitLab validation next, then follow the plan's solo-engineer sequence. Finish one slice with relevant evidence and a board update before the next. Do not claim CI is enforced merely because a YAML file exists.

## Validation and environment limits

For application changes: narrow relevant tests first, then `pnpm run check` at the repository root and `python3 -m unittest discover -s tests -t .` from `ingestion/`. For affected frontend work, follow the package-specific build/typecheck/test scripts; Backstage has a separate install and a local dependency on the built shared chat package. A real destination Backstage host is still required for integration proof.

For documentation changes, use the declared `requirements-docs.txt` and run `mkdocs build --clean --strict`.

**Do not read that split as a choice.** Most slices touch both, and a slice that edits any document is a documentation change however it started: `pnpm run check` runs no docs build, and the docs build is the only thing that checks a documentation LINK. On 2026-09-27 a board row citing an ADR filename that did not exist passed `pnpm run check` and both Python suites and left CI red for nine commits, because nothing local looks at links. CLAUDE.md's green checkpoint therefore names **four** gates unconditionally - `pnpm run check`, both Python suites, and `mkdocs build --strict` - and that is the definition to use here. The copied `.venv-docs` was broken; recreate an environment rather than relying on its old interpreter path. Example:

```sh
python3 -m venv /tmp/rag-handoff-docs-venv
/tmp/rag-handoff-docs-venv/bin/python -m pip install -r requirements-docs.txt
/tmp/rag-handoff-docs-venv/bin/python -m mkdocs build --clean --strict --site-dir /tmp/rag-handoff-docs-site
```

The review observed passing backend/Python checks alongside reproduced defects. It did not establish live AWS transaction behavior, account configuration, source connectivity, model access, billing attribution or Backstage proxy authentication. Obtain those facts when their slice requires them. Missing account details do not prevent local correctness work; never invent credentials, IDs, CIDRs or live proof.

No AWS deployment, source implementation or commit was performed by the planning task. Deployment and destructive legacy retirement are separate actions with their recorded gates.

## Suggested prompt for the next model (SUPERSEDED)

> The prompt below asks the next model to implement the plan "one slice per session, starting with
> P0". That is no longer the state. A more accurate instruction: read `docs/archive/PROJECT-PLAN.md` for
> status, `docs/decision-log.md` D-26 to **D-44** for the contracts (D-44 is the highest; this line said D-35), and
> `docs/archive/plans/post-review-remediation-plan.md` for what is still open. Do not treat local green as
> evidence - D-35 records two gates that were themselves broken.

## Original suggested prompt

> Read `IMPLEMENTATION_HANDOFF.md` and its authoritative references. Implement the owner-confirmed `docs/archive/plans/final-improvements-plan.md` one slice per session, starting with P0. Use the saved evidence, preserve unrelated changes, and do not repeat settled planning questions. Run the required checks, update the project board with actual evidence, and report remaining integration dependencies honestly. Do not deploy AWS resources as part of the first local slice.
