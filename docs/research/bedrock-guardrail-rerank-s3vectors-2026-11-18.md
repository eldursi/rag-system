# Bedrock guardrail tiers, Rerank IAM scope and S3 Vectors index mode

Date read: 2026-11-18 (all sources below, read that day). Read-only research; no code changed.
URL names are the AWS docs pages. "Live" means a read-only call on this account (284455008985, eu-west-1).

## Summary

| # | Question | Result |
|---|----------|--------|
| 1a | Grounding filter has no tier in CloudFormation | CONFIRMED. The API has `tierConfig` for grounding. CloudFormation does not. |
| 1b | Standard tier needs a guardrail profile | CONFIRMED. `eu.guardrail.v1:0`; from eu-west-1 it routes to 4 Regions, as `infra/model-residency.ts` says. |
| 2 | `bedrock:Rerank` on `*` | CONFIRMED correct. `Rerank` has no resource type. AWS's own policy uses `*`. `InvokeModel` on the reranker model IS also needed. |
| 3 | ENHANCED index mode | Premise PARTLY WRONG. The mode exists. The local CLI hides it. This bucket is already ENHANCED. |

## 1. Guardrail tiers

### 1.1 CloudFormation has no tier for the grounding filter

- Source: https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-guardrail-contextualgroundingpolicyconfig.html
- Quote: the only property is "`FiltersConfig` ... *Required*: Yes ... *Type*: Array of ContextualGroundingFilterConfig". There is no `TierConfig`.
- Live check: `aws cloudformation describe-type --type RESOURCE --type-name AWS::Bedrock::Guardrail --region eu-west-1`. Its schema `ContextualGroundingPolicyConfig` has only `FiltersConfig`. The tier enums in the schema are only `ContentFiltersTierName` and `TopicsTierName` (`CLASSIC | STANDARD`).
- Content filters do have a tier in CloudFormation. Source: https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-bedrock-guardrail-contentpolicyconfig.html . Quote: "`ContentFiltersTierConfig` ... The tier that your guardrail uses for content filters."
- The Bedrock API does have it. Source: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_CreateGuardrail.html . The request syntax shows `contextualGroundingPolicyConfig` with `filtersConfig` and `tierConfig: { tierName }`. Source: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_GuardrailContextualGroundingPolicyConfig.html . Quote: "**tierConfig** The tier that your guardrail uses for contextual grounding."
- Verdict: the `[VERIFY]` comment in the construct is right. On `standard`, the grounding filter stays Classic through CloudFormation.
- Impact: `infra/constructs/query-api-construct.ts` lines 158-160, remove `[VERIFY]` and say "confirmed 2026-11-18". D-99 in `docs/decision-log.md` and ticket 15: the `standard` tier does not change grounding scores. The calibration of the 0.7 threshold (tickets 13/14, ADR-0008) stays on Classic. A real Standard grounding check needs a custom resource calling `UpdateGuardrail`, or a CloudFormation release. Re-check `describe-type` before each tier decision.
- Also note a second gap: the CloudFormation key is `CrossRegionConfig.GuardrailProfileArn` (schema pattern `...:guardrail-profile/[a-z0-9-]+[.]guardrail[.]v[0-9:]+$`), while the API key is `guardrailProfileIdentifier`. The construct uses the ARN form, which is correct for CloudFormation.

### 1.2 Standard tier needs cross-Region inference (guardrail profile)

- Source: https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-tiers.html
- Quote: "Guardrails with Standard tier also use cross-Region inference." Table row: "Cross-Region inference | Supported | Not supported". Migration step: "Modify your guardrail to use Standard tier and cross-Region inference."
- The same page says grounding Standard tier is available in Frankfurt, Ireland, Milan, Paris, Spain and Stockholm (plus US and Tokyo). Quote: "Requests that specify Standard tier for contextual grounding checks in any other Region fail with a validation error." eu-west-1 (Ireland) is in the list.
- Same page, when Classic fits: "Your contextual grounding thresholds are tuned for Classic tier and have not been re-tested against Standard tier." This supports keeping Classic as the default.
- Unverified: whether Bedrock accepts `crossRegionConfig` on a guardrail whose every policy is Classic (the grounding guardrail, when no tier can be set). The docs do not say. Check on the first dev deploy with `guardrailTier=standard`.
- Impact: none to code. The construct already sends `crossRegionConfig` only on `standard`.

### 1.3 Profile `eu.guardrail.v1:0` and its Regions

- Source: https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-cross-region-support.html
- Quote: "arn:aws:bedrock:source-region:account-id:guardrail-profile/eu.guardrail.v1:0".
- Source row `eu-west-1`: "eu-central-1, eu-west-1, eu-west-3, eu-north-1". The `eu-central-1`, `eu-west-3` and `eu-north-1` rows list the same four. `eu-south-1` adds itself; `eu-south-2` adds itself; `il-central-1` adds `eu-south-1` and itself.
- Quote: "Destination lists differ by source Region. ... Use the row for your own source Region rather than assuming a single EU-wide list."
- The ARN pattern is also confirmed by the service reference: `arn:${Partition}:bedrock:${Region}:${Account}:guardrail-profile/${ResourceId}` (https://servicereference.us-east-1.amazonaws.com/v1/bedrock/bedrock.json).
- Verdict: `GUARDRAIL_PROFILE_DESTINATIONS` in `infra/model-residency.ts` (eu-west-1 to eu-central-1, eu-west-1, eu-west-3, eu-north-1) matches the docs. All four are in `ALLOWED_MODEL_REGIONS`.
- Impact: none. Optional: add the `eu-central-1`, `eu-west-3`, `eu-north-1` source rows if the stack moves Region. The table is hand-copied, so a doc change would not reach it; re-read the page each quarter.

## 2. `bedrock:Rerank` IAM scoping

### 2.1 Resource types of `Rerank`

- Source: https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonbedrock.html (action table: `Rerank`, SDK client bedrock-agent-runtime, access level Write, no condition keys) and the machine-readable https://servicereference.us-east-1.amazonaws.com/v1/bedrock/bedrock.json .
- Service reference entry for `Rerank`: `{"Name": "Rerank", "Annotations": {"Properties": {"IsDataPlane": true, ... "IsWrite": true}}, ...}`. It has no `Resources` list and no `ActionConditionKeys`. `InvokeModel`, in contrast, lists `foundation-model`, `inference-profile` and 10 other resource types.
- Verdict: `Rerank` supports no resource type, so `Resource: "*"` is the only possible scope. The `[VERIFY]` comment is confirmed.
- Source: https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-prereq.html . AWS's own policy: `"Action": ["bedrock:Rerank"], "Resource": "*"`.
- Impact: `infra/constructs/query-api-construct.ts` lines 404-409, replace `[VERIFY]` with the source. Optional cdk-nag/IAM-lint suppression reason: "Rerank has no resource type".

### 2.2 Reranker model ARN format

- Source: service reference `foundation-model` resource: `arn:${Partition}:bedrock:${Region}::foundation-model/${ResourceId}` (no account).
- Reranker ARNs in eu-central-1:
  - `arn:aws:bedrock:eu-central-1::foundation-model/cohere.rerank-v3-5:0`
  - `arn:aws:bedrock:eu-central-1::foundation-model/amazon.rerank-v1:0`
- The model IDs come from https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html (`amazon.rerank-v1:0`, `cohere.rerank-v3-5:0`).

### 2.3 EU Regions with Rerank

- Source: https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html
- Table: "Amazon | Rerank 1.0 | amazon.rerank-v1:0 | ap-northeast-1, ca-central-1, eu-central-1, us-west-2". "Cohere | Rerank 3.5 | cohere.rerank-v3-5:0 | ap-northeast-1, ca-central-1, eu-central-1, us-east-1, us-west-2". Column is "Single-region model support".
- Verdict: eu-central-1 is the only EU Region, for both models. The comment in `infra/model-residency.ts` ("Bedrock Rerank exists in the EU only in eu-central-1") is correct. The design pin is right.
- Impact: none.

### 2.4 Is `InvokeModel` on the reranker also needed

- Source: https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-prereq.html
- Quote: "To use Rerank directly with a list of sources, the user role needs permissions to use both the `bedrock:Rerank` and `bedrock:InvokeModel` actions. Similarly, to prevent usage of a reranking model, you must deny permissions for both actions."
- Quote (table): "Use reranking independently | bedrock:Rerank; bedrock:InvokeModel, optionally scoped to the reranking models".
- Also: "For third-party models (such as Cohere Rerank), your IAM role also needs `aws-marketplace:ViewSubscriptions` and `aws-marketplace:Subscribe` permissions." (Applies when the model is first enabled; unverified whether the runtime role needs them at call time.)
- Verdict: yes, `InvokeModel` is needed, scoped to the reranker `foundation-model` ARN. The construct says it is "already granted ... through the foundation-model/* wildcard". That holds only if that wildcard covers `eu-central-1`. Check the existing statement: if its Region is only `eu-west-1`, `Rerank` fails with AccessDenied.
- Impact: `infra/constructs/query-api-construct.ts` around the `foundation-model/*` statement (above line 404) and ticket 16 / D-100. Add a test that the role has `bedrock:InvokeModel` on `arn:aws:bedrock:eu-central-1::foundation-model/<reranker id>`.

## 3. S3 Vectors index mode

### 3.1 The mode exists

- Source: https://docs.aws.amazon.com/AmazonS3/latest/userguide/s3-vectors-index-mode.html
- Name: `indexMode`, values `CLASSIC` and `ENHANCED`. Per-bucket default: `defaultIndexMode`. Per-query override: `queryMode` on `QueryVectors`.
- Quote: "Indexes in vector buckets created before September 30, 2026 use `CLASSIC` by default, including indexes you create in those buckets later."
- Quote: "Changing an index to `ENHANCED` takes effect in place, with no re-ingestion, no changes to your queries or your application, and no additional charge."
- Where set: `UpdateIndexMode` (per index), `PutVectorBucketDefaultIndexMode` (bucket default). Read with `GetIndex` and `GetVectorBucket`.
- Quote: "Changing an index to `ENHANCED` is reversible if your vector bucket was created before September 30, 2026." Console cannot revert; CLI, SDK and REST can.
- Quote: "On an `ENHANCED` index, a query that exceeds the limit [100 filter constraints] returns a validation error."
- Impact: ticket 51 premise on the mode is right.

### 3.2 `GetIndex` returns `indexMode`

- Source: https://docs.aws.amazon.com/AmazonS3/latest/API/API_S3VectorBuckets_GetIndex.html . Response syntax includes `"indexMode": "string"` inside `index`, next to `metadataConfiguration.textSearchConfigurations`.
- Live, this account, raw HTTP body (`aws s3vectors get-index ... --debug`), index `ragingestionstack-s3vectorskbvectorindex21db8e44-dwvekvulwnxq`, bucket `ragingestionstack-s3vectorskbvectorbucketf84d2ab0-ja8vy8mmpvdx`, eu-west-1: `"creationTime":1795004859, ... "indexMode":"ENHANCED"`.
- Live `get-vector-bucket`, raw body: `"creationTime":1795004857, ... "defaultIndexMode":"ENHANCED"`.
- Why the ticket saw no field: AWS CLI 2.36.43 on this machine drops `indexMode` and `defaultIndexMode` from the parsed output (its service model predates the field). `aws s3vectors help` lists no `update-index-mode`, so step (2) and (3) of the ticket fail with "invalid choice" on this CLI. Update the CLI or use an SDK/raw call to read or change the mode.
- Why it is ENHANCED already: the bucket was created 2026-11-18, after 2026-09-30, so ENHANCED is the default. The ticket's claim that "the dev bucket predates 2026-09-30, so its index is CLASSIC" does not hold for this bucket (a different, older bucket in another account or Region could still be CLASSIC; not checked, only one bucket exists in eu-west-1 here).
- Verdict: the ticket was written on a half-right premise. The feature exists, but the evidence ("no `indexMode` field") came from a stale CLI, and the target state is already true.

### 3.3 CloudFormation / CDK

- Source: https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-s3vectors-index.html . `AWS::S3Vectors::Index` properties: `DataType, Dimension, DistanceMetric, EncryptionConfiguration, IndexName, MetadataConfiguration, Tags, VectorBucketArn, VectorBucketName`. No index mode.
- Live schema (`describe-type`, eu-west-1): `AWS::S3Vectors::Index` has the same list; `AWS::S3Vectors::VectorBucket` has `VectorBucketName, VectorBucketArn, CreationTime, EncryptionConfiguration, Tags`. No default index mode. (The Index docs page also does not list `textSearchConfigurations`-style or mode options.)
- Verdict: ticket 51's note "CloudFormation has no index-mode property" is correct. The CDK `CfnIndex` / `CfnVectorBucket` in `infra/constructs/s3-vectors-kb-construct.ts` cannot set it.

### 3.4 Impact on ticket 51

- Change the ticket: step (1) becomes "read `indexMode` with a current CLI or raw call"; steps (2)-(3) are needed only for a bucket created before 2026-09-30.
- Record in the decision log: dev index `indexMode=ENHANCED`, bucket `defaultIndexMode=ENHANCED` (values above, read 2026-11-18). This satisfies the first two "Done when" items without any change.
- Remaining work: the filter-constraint tests (at most 100 constraints, no `startsWith`/`stringContains` through the Knowledge Base) and the ticket 34 production `GetIndex` assertion. Note the ticket-34 assertion must use a CLI that shows the field.
- Caveat: the ticket's "no `$startsWith` through the Knowledge Base" is not examined here.

## Not checked

- `aws___search_documentation` and `aws___retrieve_skill` (the `amazon-bedrock` skill) were not available as tools in this run, so only the official docs pages, the service reference JSON and live read-only calls above were used.
- The `Rerank` row text in the Service Authorization Reference HTML page was too large to read in full; the machine-readable service reference was used for resource types.
