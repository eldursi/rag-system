# Architecture-review evidence — 22 September 2026

Baseline: `73a4189`. This bundle was copied into the repository for a self-contained implementation handoff. Source paths/line numbers and test results are historical observations at that baseline, not proof of the current deployment.

**Authority:** `docs/plans/final-improvements-plan.md`, its confirmed owner decisions and amended ADRs govern implementation. `review.md` and independent reports contain earlier alternatives, rejected refactors and recommendations superseded during the owner interview. Do not use them to reopen decisions or to implement durable replay, a generic ingestion framework, or a limited-user pilot.

- `reproductions/`: runnable offline defect demonstrations, instructions and baseline outputs. Fakes are not AWS integration proof.
- `principal-review/`: independent defect and architecture challenges; text-only scope fact check.
- `experimental-trial-architecture.mmd`: intended text-only/Backstage trial data flow; proposed pause/freshness controls are labelled.
- `architecture.svg` and `architecture.mmd`: broader baseline topology including optional capabilities, not a mandate to enable them.
- `clean-architecture.mmd` and `deployment-dependency.mmd`: source dependencies and deployment dependencies.
- `review.md`: full historical architecture review.
- `validation/`: historical check/synth/docs output. Earlier failures are retained as evidence, not current task status.

Some historical reports mention the original workstation or temporary paths. Use repository-relative reproduction commands in `reproductions/README.md` and the source paths in the final plan. No implementation step requires those old absolute paths.

`SHA256SUMS.txt` inventories this bundle at handoff. The final plan contains the source-of-truth AWS and Clean Architecture diagrams, so rendering the historical HTML report is unnecessary.
