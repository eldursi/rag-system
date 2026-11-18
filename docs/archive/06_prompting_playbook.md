> **Archived 2026-11-18 (D-110).** Historical record: the Cursor Composer build playbook (v3.1) from mid 2026. The repo now works through AGENTS.md and the tickets in `.scratch/`. Current facts: AGENTS.md, docs/ci-pipeline.md.

# Composer Prompting & Enforcement Playbook (v3.1)

> Drive Cursor Composer to build this fast and without deviation. Principle: **prose rules are probabilistic; compiled/tested gates are deterministic.** Back every rule with a failing build. CI is **GitLab CI**.

## 0. The core idea
An `AGENTS.md` makes the agent *more likely* to comply; the verification loop *constrains* it. Encode invariants as failing builds (lint, fitness tests, CI), not paragraphs.

## 1. Before the first prompt (you, not the agent)
1. Scaffold the skeleton yourself: folders, `package.json`, `tsconfig`, ESLint config (rules below), CDK app stub, passing `cdk synth`. Commit green.
2. `cdk bootstrap aws://<dev-account>/eu-west-1`.
3. Wire enforcement gates before Slice 1.
4. Put `AGENTS.md` at repo root.
5. **VERIFY AWS launch-week facts before implementation (ADR-0011):** eu-west-1 Managed KB/connectors, S3 Vectors support, the managed-KB CDK/API path (native `Cfn` vs Lambda-backed custom resource), and the target agentic runtime operation shape. Pricing evidence is not a Step 0 blocker; reconcile it against the first real bill / before budget approval (ADR-0006). Write the chosen provisioning approach into `ManagedKbConstruct` before the agent builds Slice 1. *(2026-07-16: retrieval engine chosen - S3 Vectors, ADR-0017; no measured bake-off.)*

## 2. Per-slice prompt template
```
We are building Slice <N>: <name>.
Context (obey): AGENTS.md (repo root). This slice OWNS: <paste>. MUST NOT TOUCH: <paste>.
Relevant facts: <paste only the API/decision facts this slice needs>.
Task in order:
1. Interface(s) + fake + tests FIRST. Stop and show me. No real adapter yet.
2. (after I confirm) Real adapter behind the interface.
3. Green-checkpoint: tsc, lint, vitest, cdk synth. Show cdk diff if infra changed. Do NOT deploy.
Acceptance criteria: <paste>.
Rules: don't change port signatures or other slices' files; don't change tests to pass; if you need a decision (model ID, connector, CDK approach), STOP and ask.
```

## 3. Enforcement tooling

### 3a. No AWS in core (ESLint)
```js
// .eslintrc.cjs (override)
{ files: ['src/core/**/*.ts','src/modules/**/*.ts'],
  rules: { 'no-restricted-imports': ['error', { patterns: [
    { group: ['@aws-sdk/*','aws-cdk-lib','aws-cdk-lib/*','@aws-cdk/*','aws-lambda'],
      message: 'AWS belongs in src/adapters only.' } ] }] } }
```

### 3b. Boundaries & seams (fitness test - split per ADR-0012)
```ts
// src/tests/ports.fitness.test.ts  (agents must NOT edit *.fitness.test.ts)
// Real seams: must have >=2 REAL (production) adapters. A fake does NOT count.
const REAL_SEAMS = ['AnswerGenerationPort'];
// External-boundary ports: must have exactly one real adapter + one fake.
const BOUNDARY_PORTS = ['ExactLookupPort','CostGuardPort','AuditLogPort'];
// assert each REAL_SEAM has >=2 non-fake files that `implements <PORT>`;
// assert each BOUNDARY_PORT has exactly one non-fake adapter + one fake.
```
Note: `AnswerGenerationPort` (D-68; it was `RetrievalPort`) is a real seam in code - `BedrockRetrieval` (the former Managed KB engine: code only since D-109, deployed by no stack, ticket 61 decides its removal; `Retrieve`/`AgenticRetrieveStream`) and `S3VectorsRetrieval` (target S3 Vectors engine, `RetrieveAndGenerate`), selected by `RETRIEVAL_BACKEND`. The boundary ports keep a fake for testability but are **not** substitution seams; counting the fake as a second adapter was the bug ADR-0012 fixes. `GenerationPort` is removed (no real adapter). `IngestionSourcePort` is also removed (2026-07-17, owner-confirmed) - it never had a production adapter; Python owns ingestion end-to-end and its seam (`SourceAdapter`, `ObjectStore`, `KbSync`) lives in `ingestion/common/engine.py`, outside this TS fitness test's scope.

### 3c. Region pin (fitness test)
Synthesize the app; assert every stack `env.region === 'eu-west-1'`.

### 3d. Agentic-cost guard (unit test)
Assert the agentic adapter NEVER calls the verified agentic runtime operation without `maxAgentIteration` set, and that the Cost Guard runs before it.

### 3e. Pre-commit
Husky + lint-staged running `tsc --noEmit` and `eslint` on staged files.

## 4. GitLab CI (`.gitlab-ci.yml`)
```yaml
stages: [validate, test, synth, deploy-dev, deploy-prod]
variables: { AWS_REGION: eu-west-1 }
validate:   { stage: validate, script: [pnpm i --frozen-lockfile, pnpm tsc --noEmit, pnpm lint] }
test:       { stage: test, script: [pnpm test] }
synth:      { stage: synth, script: [pnpm cdk synth, pnpm cdk diff --context env=dev || true], artifacts: { paths: [cdk.out/] } }
deploy-dev: { stage: deploy-dev, script: [pnpm cdk diff --context env=dev, pnpm cdk deploy --context env=dev --require-approval never], environment: { name: dev }, rules: [{ if: '$CI_COMMIT_BRANCH == "main"' }] }
deploy-prod:{ stage: deploy-prod, script: [pnpm cdk diff --context env=prod, pnpm cdk deploy --context env=prod --require-approval never], environment: { name: prod }, when: manual, rules: [{ if: '$CI_COMMIT_BRANCH == "main"' }] }
```
Lint+test+synth gate every MR; prod is `when: manual` with `cdk diff` shown; laptop never deploys prod.

## 5. Local workflow
`cdk synth` → `cdk diff --context env=dev` → `cdk deploy --context env=dev` (DEV only). Use `--context env=` switching so the same code targets dev locally and prod via CI.

## 6. Multi-agent strategy (honest)
Most slices are a chain (4→5→6→7→8) - build sequentially. Genuinely parallel: independent source/tool slices once the KB seam is proven. One agent = one slice = one git worktree/branch; never two agents in the same files; each branch passes the full green checkpoint before merge.

## 7. Failure modes (and the answer)
- Agent weakens a test → tests author-owned; `*.fitness.test.ts` off-limits; review test diffs.
- Agent calls the agentic runtime operation unbounded → 3d unit test fails the build.
- Agent inlines the KB instead of the construct → review + the wiring fitness test that pins the native KB in `S3VectorsKbConstruct` (the legacy `ManagedKbConstruct` was deleted, D-109).
- IaC blast radius → laptop reaches dev only; prod = CI + manual approval + `cdk diff`.
- Agent invents a model ID/connector → AGENTS.md says stop-and-ask; slice spec pins specifics.

## 8. One-line summary for the room
*We don't trust the agent to follow rules; we make the rules into failing builds. It moves fast inside a cage of compile-time and test-time gates, deploys locally only to dev, and reaches prod only through a reviewed, manually-approved pipeline.*
