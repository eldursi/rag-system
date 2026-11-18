# Final deployment correctness review

Scope: read-only review of `c7da632` against `73a4189`, focused on the fresh-account production path, GitLab CI, IAM wiring, Backstage delivery/proxying, retention, and recovery. I did not treat the checked-in destination placeholders, absent account/host facts, unconfirmed SNS subscription, bootstrap, secret population, or pending live drills as code defects.

## Findings

### Conditional integration risk — the shipped Backstage proxy config may drop POST bodies

**Files:** `frontend/packages/backstage-plugin-rag/app-config.rag.example.yaml:12-22`; the duplicated installation snippet is at `frontend/packages/backstage-plugin-rag/README.md:82-88`.

**Trigger:** Install the required plugin in a Backstage host whose middleware consumes the JSON request body before proxying, merge the shipped proxy endpoint, and submit either `/query` or `/feedback`. Backstage's proxy documentation says consumed POST bodies must be restored by setting root-level `proxy.reviveConsumedRequestBodies: true`; this config omits it.

**Impact:** Such a host forwards an empty body. The RAG Lambda then rejects `/query` as missing `text` and `/feedback` as malformed. This is not a proven blocker without the destination host/version because not every middleware arrangement consumes the body, but it is a concrete integration risk in the provided host template.

**Minimal fix:** Add `reviveConsumedRequestBodies: true` beside `proxy.endpoints` in both examples. Add a host/proxy integration check that submits JSON through `/api/proxy/rag/query` and `/feedback` and asserts the upstream receives the bodies. Backstage's official proxy documentation describes this requirement: <https://backstage.io/docs/plugins/proxying/>.

**Evidence:** Both operations are POST-only in the template. The application handler requires `application/json` and parses `event.body` (`src/adapters/serving/lambda-handler.ts:99-125`, `170-194`). This is independent of the still-pending destination-host acceptance proof.

### High — the documented Backstage tarball cannot carry its runtime dependency to a fresh host

**Files:** `frontend/packages/backstage-plugin-rag/package.json:18-20,29-41`; emitted imports in `frontend/packages/backstage-plugin-rag/dist/hooks/useRagClient.js:3` and `dist/components/AskDocs/AskDocs.js:5`.

**Trigger:** Follow the README's required clean-host delivery path and install the exact plugin tarball (or try to publish it to an internal registry) without also reproducing this repository's sibling `packages/rag-chat-core` directory.

**Impact:** The packed plugin declares `"@rag/chat-core": "file:../rag-chat-core"`, but the tarball includes only the plugin `dist`, README, config example, and package manifest. The emitted JavaScript still imports `@rag/chat-core` and `@rag/chat-core/react`. A destination host therefore cannot resolve the dependency from the plugin artifact. The package is also marked `private`, so the README's internal-registry path cannot be used as written. Backstage is a launch requirement, making this a release blocker rather than a packaging nicety.

**Minimal fix:** Publish `@rag/chat-core` to the approved internal registry and depend on a real version, or bundle that code into the plugin artifact. Remove `private` only if registry publication is selected. Prove the result by installing the produced tarball into a temporary clean Backstage-compatible package with no sibling checkout, then resolving/building the plugin.

**Evidence:** A local isolated `npm pack` produced a 47-file, 18.1 kB archive. Inspection of the archived `package.json` preserved the `file:../rag-chat-core` dependency; `tar -tf` contained no chat-core package, while the compiled files retained bare imports from it. No repository files were changed.

### Medium — GitLab's required frontend gate never validates the Backstage package

**Files:** `.gitlab-ci.yml:49-59`; `frontend/package.json:6-19`.

**Trigger:** Introduce a compile, dependency, lockfile, or packaging regression under `frontend/packages/backstage-plugin-rag`, then run the configured GitLab validation and production review jobs.

**Impact:** The `frontend` job runs root workspace typecheck/test/build, but the workspace list explicitly excludes `backstage-plugin-rag`. The isolated `backstage:install` and `backstage:check` commands are never called. All GitLab gates can be green and permit the backend production deployment while the required pilot client cannot be built or packaged. This also explains why the broken local dependency above passes CI.

**Minimal fix:** Add a separate Backstage validation job, or append `npm run backstage:install && npm run backstage:check` to the frontend job. Have the check perform an isolated artifact-install test after fixing package delivery, and retain the tarball as a reviewed artifact if that is the chosen delivery unit.

**Evidence:** `npm run typecheck/test/build` uses `--workspaces`; the only workspaces are `rag-chat-core`, `rag-chat-ui`, and `apps/*`. The Backstage package has its own lockfile and install flow by design, so none of those commands reaches it.

### Hardening note — the deploy job is bound to inputs, but not to a frozen cloud assembly/change set

**Files:** `scripts/deploy-production.ts:8,43-68,84-95`; `.gitlab-ci.yml:74-103`.

**Trigger:** Approve `deployment:production` after `deployment:review`, then let a context lookup, asset build, tool/runtime behavior, or live CloudFormation state change before the deploy job re-synthesizes. The Git revision and JSON config remain identical.

**Impact:** The review artifact records only revision, config hash, account, and stack names. The review runs `cdk diff`; the deploy later runs a fresh `cdk deploy`. Neither the synthesized cloud assembly/template hashes nor a CloudFormation change-set ID is recorded, and GitLab preserves only `deployment-review.json`. The implementation does satisfy the plan's explicit same-revision/config/account/stack acceptance language; freezing the exact template/change set would strengthen the broader comment about the reviewed diff. I did not find a concrete nondeterministic input in this revision, so this is hardening rather than a confirmed launch blocker.

**Minimal fix:** Prefer creating CloudFormation change sets in the review job and execute those exact reviewed change sets after approval. Alternatively synthesize once, archive and hash the full `cdk.out`/assets, diff that assembly, and deploy that same verified assembly; add a last-moment diff/drift stop when live state has changed.

**Evidence:** `runCdk('diff', ...)` and `runCdk('deploy', ...)` are separate invocations. `ReviewArtifact` has no template, asset, assembly, diff, or change-set digest, and the CI artifact list contains only the JSON record.

### Pending operating proof — production retention alone does not provide a recovery source

**Files:** `infra/ingestion-stack.ts:70-92`; `docs/RUNBOOK.md:92-109`; `docs/PROJECT-PLAN.md:22`.

**Trigger:** An exporter or operator overwrites/deletes a corpus object or Manifest, or corrupts the Exact/Freshness table after deployment, before a manual ad hoc snapshot has been taken.

**Impact:** Production `RETAIN` keeps the latest resource, including its bad state. The corpus bucket has no versioning, and the state tables have no point-in-time recovery. For Manifest loss in particular, the ingestion code deliberately fails closed on corrupt state but cannot reconstruct prior deletion ownership from an overwritten unversioned object. The plan does not require PITR as the implementation: it explicitly gates launch on a destination snapshot/restore drill. This is therefore pending operating proof unless that drill demonstrates no usable recovery source.

**Minimal fix if the live drill cannot establish recovery:** Enable S3 versioning on the corpus/state bucket and DynamoDB PITR on the Exact and Freshness tables (and any table selected for operational recovery), with lifecycle/retention aligned to the agreed recovery window; alternatively provision and test a versioned AWS Backup plan.

**Evidence:** `Bucket` config has encryption/public-block/SSL/removal policy only; both `Table` definitions have key/billing/removal policy only. The runbook itself correctly states that `RETAIN` is not backup, but no corresponding backup mechanism is provisioned. This finding is about missing recovery implementation, distinct from the explicitly pending destination restore drill.

## No additional launch blockers found in the reviewed IAM/retention wiring

The target Query Lambda receives the DynamoDB transaction grant, freshness/exact/feedback/audit grants, scoped Bedrock KB/guardrail/model/profile actions, and cross-region foundation-model resources needed by the selected inference profile. The sync workflow grants its service integrations and writes watermarks only after its own zero-failure ingestion job. Audit and explicit Lambda/workflow/KB log groups use one-month retention, feedback writes a 30-day TTL into a TTL-enabled table, the operator email becomes an SNS subscription, attachment infrastructure stays absent when text-only is selected, and the production config targets only the two target stacks. Their remaining account/host confirmations are correctly recorded as live acceptance prerequisites rather than repository proof.
