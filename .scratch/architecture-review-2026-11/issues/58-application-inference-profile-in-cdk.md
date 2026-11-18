# 58 — Declare the application inference profile in CDK

Status: done
Blocked by: none
Plan row: managed-services review 2026-11-18, recommendation 1 (owner agreed 2026-11-18)
Spec: ../spec.md (Cost, Models are configuration)

## What to build
Today the tagged application inference profile (`rag-system-generation`, tag `project=rag-system`) was
created by hand with `aws bedrock create-inference-profile` and lives in no stack. Its tag is what
lets the budget see model spend; a deployer who forgets the step gets no cost signal and no warning.
Build it as a CloudFormation resource (`AWS::Bedrock::ApplicationInferenceProfile`) in
`RagRetrievalStack`: `copyFrom` = the EU system profile the deployer names (context `modelArn`,
default the `eu.` Haiku 4.5 profile), tags `project=rag-system`, and the query Lambda's `MODEL_ARN`
= the new resource's ARN. The deployer then sets only `modelArn` (the source profile); the preflight
keeps probing the source profile (1 token) and the residency check keeps accepting application
profiles. Do the same for `answerabilityModelArn` when set.

## Done when
- [ ] Synth creates 1 application profile per configured model with the tag; the Lambda env points at it.
- [ ] `deploy-dev.sh` and `deployment/README.md` no longer tell the deployer to create a profile by hand;
      the preflight warns if the stack's profile is missing after a deploy (describe call).
- [ ] The hand-made profile `qlzsl6hxx7wz` in dev is deleted after the next deploy proves the CDK one
      (operator step, recorded in the session log).
- [ ] Decision log D-107 with alternatives (keep manual step; tag the Lambda only) and why.

## Comments

### 2026-11-18 - implementer (D-107)
**Built.** `RagRetrievalStack` declares `CfnApplicationInferenceProfile` (in `aws-cdk-lib` 2.277.0) per configured model:
`copyFrom` = context `modelArn` (and a different `answerabilityModelArn`), tag `project=rag-system` from
`COST_TAG_KEY`/`COST_TAG_VALUE`, name `RagRetrievalStack-<generation|answerability>-<8 hex of sha256(source)>`.
`MODEL_ARN` / `ANSWERABILITY_MODEL_ARN` = the copy's `InferenceProfileArn`. An `application-inference-profile`
ARN passes through unwrapped. The IAM `InvokeModel` statement holds the copy, the source profile and
`foundation-model/*` (AWS: "you must also specify the foundation model in each Region associated with it",
inference-profiles-prereq). Residency check and preflight probe still use the source profile. New preflight
check 4c WARNs when a deployed `RagRetrievalStack` holds no profile (`describe-stack-resources`).
Reasons and alternatives: D-107.

**Deviation.** The ticket wanted a stable name. I made it stable per source model, not fixed: `ModelSource` and
`InferenceProfileName` require replacement, and CloudFormation creates the new resource before it deletes the
old one, so a fixed name fails every model change. A fixed `rag-system-generation` would also clash with the
hand-made dev profile.

**Tests.** `tests/model-config.test.ts` +8 (1 old test updated: it expected `MODEL_ARN` = the source ARN, which D-107
changes on purpose). `tests/deploy-preflight-cli.test.ts` +4 (the fake `aws` answers `describe-stack-resources`; the
read-only verb allowlist gained that read). `pnpm run check`: vitest 847 passed + 1 todo in 86 files (+12 are mine;
the brief's fallback baseline of 602 + 1 in 74 files predates the merges in this base), typecheck, lint and synth
green. `cdk synth --context modelArn=<eu. ARN>`: 1 `GenerationProfile` with 1 `project` tag (the app-level
`Tags.of(app)` merges, no duplicate). `mkdocs build --strict`: aborted on 1 warning not from this ticket:
`docs/verification-2026-11-18.md` is not in the `mkdocs.yml` nav. Ingestion and eval suites not run (no Python
touched; the guard refuses "eval").

**Left undone (operator).** Delete the hand-made dev profile `qlzsl6hxx7wz` after the next dev deploy proves the CDK
one; record it in the session log.

**Reviewer-owned docs: exact changes needed** (I did not edit these files):
- `docs/deploy-to-a-new-aws-account.md` line 37, row "Model ARN | `MODEL_ARN` | The ARN of the tagged application
  inference profile (Step 7). | Step 7." -> "Leave unset. The script reads the `eu.` profile ARN from Bedrock; CDK
  makes the tagged copy (D-107)."
- Same file, all of "### Step 7: Create the tagged model profile" (from "Model calls through the plain `eu.` profile
  carry no `project` tag." to the "**Worked when:**" `list-tags-for-resource` block) -> "CDK creates the tagged
  application inference profile in `RagRetrievalStack` (D-107). Nothing to do here." Move the tag check after the
  deploy step: `aws bedrock list-inference-profiles --region eu-west-1 --type-equals APPLICATION`, then
  `list-tags-for-resource` on the `RagRetrievalStack-generation-...` ARN. Or remove the step and renumber.
- `docs/17_secrets_and_tokens.md` §2a: "Copy the `eu.` profile into an **application inference profile** that carries
  the tag, and deploy with its ARN as `modelArn`", step 1 (`aws bedrock create-inference-profile ...`), step 2 and
  step 4 ("Deploy with `MODEL_ARN=<application-inference-profile ARN> ./scripts/deploy-dev.sh`") -> "CDK copies
  `modelArn` into a tagged application inference profile (D-107); deploy with the `eu.` profile ARN." Keep step 3
  (activate the cost-allocation tag). The `[VERIFY]` sentence "the query role grants `InvokeModel` on the profile ARN
  and on `foundation-model/*` in all regions" -> "on the copy, its source profile and `foundation-model/*` in all
  Regions (D-107)"; keep `[VERIFY]` until 1 live `/query` passes.
- Same file §3 table row `modelArn`: "the `eu.` inference-profile ARN from §2, or the tagged application inference
  profile from §2a" -> "the `eu.` inference-profile ARN from §2; CDK makes the tagged copy (D-107)".
- `docs/system/diagrams.md` line 19: "`answerabilityModelArn` are CDK context, normally an application inference
  profile tagged `project=rag-system` (D-56)." -> "are CDK context: the `eu.` profile. `RagRetrievalStack` copies each
  into an application inference profile tagged `project=rag-system` (D-107)." Line 232 label
  "eu. application inference profile - modelArn context, tagged project" -> "application inference profile (CDK copy
  of modelArn), tagged project".
- `docs/system/architecture.md` lines 392-397 ("The model is a `MODEL_ARN` supplied by CDK context ... It is an `eu.`
  inference profile") -> "`MODEL_ARN` is the ARN of the stack's tagged application inference profile, copied from the
  `eu.` profile in context `modelArn` (D-107)."
- `docs/RUNBOOK.md` lines 47 and 61 (`modelArn=<eu. inference-profile ARN>`) stay correct; no change.
- Stale but outside the reviewer list: `DEPLOY.md` line 93 ("the tagged application inference profile that
  `modelArn` must use"), `docs/02_architecture_diagrams.md` lines 486-498, the `src/compose.ts` line 160 comment.
