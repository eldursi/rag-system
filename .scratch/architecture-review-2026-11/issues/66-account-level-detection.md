# 66 — Account-level detection: CloudTrail, GuardDuty, Security Hub, Access Analyzer

Status: ready-for-human
Blocked by: none
Plan row: AWS best-practices check 2026-11-18 (`docs/archive/aws-best-practices-2026-11-18.md`), section 4 item 3; rows SEC04, SEC08 (logs), GENSEC03
Spec: ../spec.md (Implementation Decisions)

## What to build
Live on 2026-11-18, the dev account had no CloudTrail trail (`describe-trails` returned none), no
GuardDuty detector, no Security Hub (`not subscribed`) and no IAM Access Analyzer. These cover the
whole account, not this workload, so the owner decides them for the company account. The
company's cloud team may already run them through AWS Organizations.

- CloudTrail trail: a stored record of every AWS API call, for investigations.
- GuardDuty: threat detection from account activity.
- Security Hub: a security score against AWS best-practice controls.
- IAM Access Analyzer: lists resources that are shared outside the account.

Owner decisions to record in the same entry:

1. Which of the 4 the company account has, or who turns them on (owner checklist row 2.5).
2. Bedrock model invocation logging: keep it off (owner checklist row 2.3; logs would copy prompts
   and passages), or turn it on with text delivery off, if that gives metadata only (`[VERIFY]` in
   the Bedrock user guide).
3. A customer-managed KMS key for `/rag/audit-retrieval` (it holds query text and source IP),
   decided together with the human access role (ticket 33).

Then list the chosen services as prerequisites in `DEPLOYER.md` section 2.

## Done when
- [ ] Owner checklist rows 2.3 and 2.5 filled, with the date.
- [ ] Decision-log entry for the 3 decisions above, with alternatives.
- [ ] `DEPLOYER.md` section 2 lists the account prerequisites that were chosen.

## Comments
- 2026-11-18: filed from the best-practices check. Nothing here runs from this repo.
