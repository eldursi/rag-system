# 58 — Declare the application inference profile in CDK

Status: ready-for-agent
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
