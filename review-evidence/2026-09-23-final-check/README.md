# Final implementation review — 23 September 2026

Reviewed commit: `c7da6320285570f655ca0f008868b1bdf2c6fae6`, including the improvement changes since `73a4189`. The worktree was clean when reviewed. This review changes documentation/evidence only; no application fixes, commits, AWS calls or deployments were performed.

**Verdict: changes required before trial sign-off.** Local checks pass, but seven actionable findings remain. Five affect the new-account trial directly, one affects upgrading an existing Exact Match table, and one leaves required Backstage code outside CI. The project board already distinguishes local implementation from outstanding destination proof; its `CODE-COMPLETE` labels do not establish acceptance.

## Required fixes

### F1 — P1: the urgent-pause write uses a reserved DynamoDB word

Location: [scripts/freshness-control.ts](../../scripts/freshness-control.ts), line 56.

The pause UpdateExpression uses `operator` without an expression-name alias. `OPERATOR` is reserved, so DynamoDB rejects this expression instead of engaging the pause. Local tests inspect values but do not validate the service expression grammar. This is a command-shape finding checked against the [AWS reserved-word list](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ReservedWords.html), not a live service reproduction.

Fix: alias the attribute using `#operator` and `ExpressionAttributeNames`. Add a command-contract regression and prove pause/resume against the destination table before opening access.

### F2 — P1: a query can miss a successfully committed urgent pause

Location: [src/adapters/dynamo/dynamo-freshness-gate.ts](../../src/adapters/dynamo/dynamo-freshness-gate.ts), lines 58–60.

The BatchGet request omits `ConsistentRead: true`. [AWS documents eventual consistency as the default](https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_BatchGetItem.html). A stale replica can return the previous unpaused state and admit a request that starts after the pause write completed. This is separate from the documented allowance for requests already in flight.

Fix: request strong consistency for the control-table reads; assert the emitted request in tests. The saved offline probe simulates a stale replica and currently returns `available`. It is not evidence of a measured AWS propagation delay.

### F3 — P1: incomplete GitLab exports can refresh stale evidence indefinitely

Locations: [ingestion/gitlab_export/handler.py](../../ingestion/gitlab_export/handler.py), lines 67–78; [gitlab_client.py](../../ingestion/gitlab_export/gitlab_client.py), lines 117–152; [sync-workflow-construct.ts](../../infra/constructs/sync-workflow-construct.ts), lines 161–182.

A listed file whose download fails remains in `seen_keys`, correctly preserving its old object and deletion ownership. However, export still succeeds with a new capture timestamp. Bedrock can index the retained old object with zero document failures, advancing the source watermark. Repeated failures keep that old evidence apparently fresh beyond 28 hours, including content that has since been deprecated or removed during a listing/fetch race.

Fix: make export completeness explicit. Fail an incomplete export or prevent it from advancing the watermark; preserve ownership and alert. Regression: fail one previously indexed file fetch repeatedly, verify the old watermark remains unchanged, and verify query admission eventually closes.

### F4 — P1: overlap protection begins after shared export state has been mutated

Locations: [infra/constructs/sync-workflow-construct.ts](../../infra/constructs/sync-workflow-construct.ts), lines 115–140; [ingestion/gitlab_export/sync.py](../../ingestion/gitlab_export/sync.py), lines 34–77. Confluence has the same ordering exposure.

Scheduled and manual executions can both export before either calls StartIngestionJob. They can race S3, exact rows and manifest writes. A deterministic local two-thread probe lets a newer export finish, then resumes an older export: both succeed and the older body, exact row and manifest win. A later Bedrock conflict cannot undo those writes; if the first job has finished, the second start may succeed too.

Fix: enforce exclusive source/workflow ownership before any export mutation and retain it through indexing. Handle crash, timeout, ownership and expiry safely; an expired owner must not continue writing after ownership transfers. A monotonic watermark condition alone does not protect the projections. Regression: concurrent manual/nightly runs cannot roll evidence or manifests back.

### F5 — P1 for existing deployments: unchanged exact rows never acquire the new evidence version

Locations: [ingestion/gitlab_export/manifest.py](../../ingestion/gitlab_export/manifest.py), lines 85–90; [src/adapters/dynamo/dynamo-exact-lookup.ts](../../src/adapters/dynamo/dynamo-exact-lookup.ts), lines 98–101.

The new reader rejects unversioned rows, but existing manifest entries already use manifest version 2. Unchanged documents produce no identifier writes, so an ordinary nightly sync or Bedrock re-index cannot migrate their old title-only rows. Their identifier queries return a backend error indefinitely until content changes or an explicit rebuild occurs.

Fix: implement a versioned projection migration or a safe, documented forced rebuild, then verify it before enabling the strict reader. Regression: a baseline-compatible manifest and old row migrate without source edits, and a second run is stable. This is an upgrade blocker, not a blocker for a genuinely empty destination table.

### F6 — P1: the advertised Backstage package is not portable

Location: [frontend/packages/backstage-plugin-rag/package.json](../../frontend/packages/backstage-plugin-rag/package.json), line 36; installation instructions in that package's README.

The package depends on `@rag/chat-core` through `file:../rag-chat-core`. Pack inspection includes 47 files but no bundled chat-core; emitted JavaScript still imports that package. Installing the plugin tarball alone in a different Backstage checkout does not provide the sibling directory. Local typechecking and pack dry-run succeed because this repository supplies it. The internal-registry option additionally needs a deliberate publishing setup; the package currently has `private: true`.

Fix: choose one supported distribution path: publish/install both packages with registry versions, bundle the shared runtime, or document and verify a complete vendored layout. Regression: install the deliverable into a clean fixture outside this repository and resolve/build the plugin without access to the source sibling.

### F7 — P2: GitLab CI skips the required Backstage package

Location: [.gitlab-ci.yml](../../.gitlab-ci.yml), lines 51–59; [frontend/package.json](../../frontend/package.json), workspace list and `backstage:*` scripts.

The frontend job runs only workspace scripts. Backstage is explicitly excluded from those workspaces, and the job never invokes its isolated install/check. Required launch UI code can therefore fail typechecking or packaging while CI remains green.

Fix: add the isolated lockfile install and Backstage check after shared packages build, including the portable-install regression from F6. Confirm an intentional Backstage error fails the required job in the actual GitLab project.

## Integration risks and remaining acceptance evidence

- **Backstage POST forwarding:** both proxy examples omit `proxy.reviveConsumedRequestBodies: true`. Hosts that consume JSON before proxying can forward a missing body. [Backstage documents this setting](https://backstage.io/docs/plugins/proxying/#passing-post-request-body). Add it to the supported template or prove it unnecessary for the selected host; exercise both query and feedback through the actual proxy. This is a host-dependent risk, not a claim that a live host was tested and failed.
- **Deployment artifact hardening:** the review artifact binds revision, configuration hash, account and stack pair, which meets the narrow same-revision/config check. Deploy re-synthesizes; the artifact does not freeze the cloud assembly or CloudFormation change set. Consider promoting a reviewed assembly/change set if exact artifact identity is required. No divergent deployment was demonstrated here.
- **External acceptance remains pending:** actual GitLab required checks/protected deployment identity, destination account/model/source/network setup, Backstage host authentication and denial tests, DynamoDB admission behavior, source/delete canaries, overlap/timeout/pause drills, alert receipt, restore evidence, and one-month retention/expiry verification. See [the project board](../../docs/PROJECT-PLAN.md). RETAIN is not a restore mechanism; demonstrate the selected snapshot/rebuild procedure without assuming PITR or S3 versioning was configured.
- **Scope retained:** the all-employee experimental trial is permitted before calibrated evaluation under the amended ADR. P8b still gates endorsed general use. Attachment/BDA work and live Jira remain deferred; their absence is not a defect in the agreed text-only trial. No new SLA, authentication programme or broad architectural refactor is proposed by this review.

## Verification performed

| Check | Result |
| --- | --- |
| Backend typecheck, ESLint, Mermaid lint | Passed |
| Backend Vitest | 269 passed, 1 TODO |
| Node evaluation-gate tests | 5 passed |
| Ingestion unittest suite | 129 passed |
| Evaluation Python suite | 10 passed |
| Frontend workspace typecheck, tests, build | Passed; 18 tests |
| Isolated Backstage typecheck/build and pack dry-run | Passed; portability is not tested by dry-run |
| CDK synth | Passed after sandbox-approved rerun |
| Strict MkDocs build | Passed |
| `git diff --check` | Passed |

The initial combined backend check hit a sandbox IPC restriction at synth; the separately approved synth passed. Backstage pack initially hit a sandbox cache restriction; its approved rerun passed. These were environment restrictions, not application failures. Local Node was v26.8.2 and Python 3.14.7; this is not a clean Node 24 GitLab runner proof.

Saved logs are under `logs/`. Frontend workspace results were observed in the tool session; only the pack rerun has a retained frontend log. `probes/` contains offline reproductions; run instructions are included below. The ingestion specialist's supporting analysis is in `ingestion-review.md`. This README is the consolidated review; it narrows host-dependent and artifact-hardening observations rather than presenting them as demonstrated failures.

```sh
# From the repository root, with existing dependencies installed:
node --import tsx review-evidence/2026-09-23-final-check/probes/freshness-controls.mjs .
python3 review-evidence/2026-09-23-final-check/probes/ingestion.py
```

Implementation handoff: address F1–F7 in small changes with the regressions above, then rerun the affected suites and required CI gate. F5 may be scheduled separately only if no existing table/endpoint is upgraded. Complete the destination evidence before Hiba's experimental-trial go/no-go. Passing local checks alone does not close the findings.
