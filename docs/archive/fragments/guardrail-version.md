> **Archived 2026-11-18 (D-110).** Historical record: an unfiled decision draft from 2026-09-23. It was never added to the decision log. Current facts: docs/decision-log.md, `tests/fitness/guardrail-version.fitness.test.ts`.

# Fragment: guardrail version pinned to the grounding threshold

Not a decision-log entry yet - `docs/decision-log.md` is owned by another agent this round. Paste
the body below as the next free `D-#` and add the board row to `docs/PROJECT-PLAN.md`.

## Proposed decision-log entry

**D-# - The guardrail VERSION carries the grounding threshold in its `Description`, so calibrating
the threshold actually reaches `/query`. (2026-09-23)**

ADR-0008 parks the contextual-grounding threshold as "moderate-high, calibrated later with eval
data". That knob was a silent no-op. `AWS::Bedrock::GuardrailVersion` has exactly two properties,
`GuardrailIdentifier` and `Description`, and `QueryApiConstruct` passed only the identifier. Every
property on `AWS::Bedrock::Guardrail` is *Update requires: No interruption*, so changing
`groundingThreshold` updated the guardrail's working DRAFT in place, left the version resource
byte-identical, and CloudFormation performed no action on it. No new version was cut, and the query
Lambda's `GUARDRAIL_VERSION` went on pointing at the old snapshot. AWS states it directly: "If you
are using a guardrail version, you must create a new version after making changes to the guardrail's
working draft. Changes to the working draft are not automatically reflected in existing versions."

Verified before fixing, on this branch, by synthesizing `RagStack` twice
(`cdk synth --context groundingThreshold=0.7` and `=0.95`) and diffing the templates: the
`AWS::Bedrock::Guardrail` draft differed (`Threshold: 0.7` vs `0.95`), the
`AWS::Bedrock::GuardrailVersion` resource was byte-identical.

**Fix:** the version's `Description` is derived from the configured threshold -
`Contextual grounding threshold <value> (ADR-0008). New version cut per threshold change.`
`Description` is *Update requires: Replacement*, so it forces a fresh `CreateGuardrailVersion`
against the already-updated draft; CloudFormation's create-then-delete ordering keeps
`GUARDRAIL_VERSION` resolving to a valid version throughout the update. The LITERAL threshold value
goes in the string, not a hash, because the Bedrock console lists versions by description and an
operator must be able to read which threshold a version snapshots. (`Description` is capped at
1-200 characters; the string is 84-85 characters in practice.) The threshold is bound to one local
that feeds both the draft filter and the description, so the enforced number and the named number
cannot drift.

**Rejected alternative - `GUARDRAIL_VERSION: 'DRAFT'`.** Bedrock accepts `DRAFT` as a version
identifier, and it would make threshold changes live immediately with none of this CloudFormation
choreography. Rejected explicitly: DRAFT is *mutable*. Anyone with console access could change what
`/query` enforces with no CloudFormation event, no `cdk diff`, and no way to establish after the
fact which threshold answered a given query. Under ADR-0009 the audit log is the entire access
story, so the grounding gate has to be an immutable numbered snapshot. The extra resource
replacement is the price of that.

**Scope:** `infra/constructs/query-api-construct.ts`, which both `RagStack` (legacy managed-KB) and
`RagRetrievalStack` (target S3 Vectors) instantiate - so both engines get the guarantee.
**Guarded by:** `tests/fitness/guardrail-version.fitness.test.ts`. Written red first; mutation-tested
twice (fix removed entirely, and `Description` replaced with a static string) - all four assertions
fail under both mutations and pass only with the threshold-derived description.

**[VERIFY] at the next dev deploy:** that `cdk diff` after a threshold change shows the
`GuardrailVersion` as a replacement, that Bedrock cuts a new numbered version, and that the running
Lambda's `GUARDRAIL_VERSION` moves to it. The reasoning is from the CloudFormation resource
reference and the Bedrock versioning docs plus synth evidence; no deploy was run from this branch.

## Board row for docs/PROJECT-PLAN.md

| H-# | Guardrail version pinned to the grounding threshold (ADR-0008 calibration knob was a silent no-op; `Description` now derives from the threshold, forcing a new version) | DONE 2026-09-23 | `infra/constructs/query-api-construct.ts`, `tests/fitness/guardrail-version.fitness.test.ts`; deploy-time behaviour `[VERIFY]` |
