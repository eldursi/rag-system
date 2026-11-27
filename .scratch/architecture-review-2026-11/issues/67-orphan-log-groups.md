# 67 — Delete the log groups left behind by deleted stacks

Status: ready-for-human
Blocked by: none
Plan row: AWS best-practices check 2026-11-18 (`docs/archive/aws-best-practices-2026-11-18.md`), rows COST03 and SUS04-BP01
Spec: ../spec.md (Implementation Decisions)

## What to build
Live on 2026-11-18, the dev account had 30 log groups from deleted stacks (`RagStack`,
`RagDocsStack`, `RagWebStack` and old custom-resource Lambdas). They have no retention, so they
never expire. They hold about 200 KB in total, so the cost is near 0; the reason is hygiene. A log
group that a Lambda creates at run time is not a stack resource, so `cdk destroy` leaves it.

Owner step. An agent never runs it, because it deletes data:

1. List the candidates and check the list by eye. The dev account is shared with another project
   (D-21): delete only names that belong to rag-system stacks.

   ```bash
   aws logs describe-log-groups --region eu-west-1 \
     --query "logGroups[?retentionInDays==null].[logGroupName,storedBytes]" --output text
   ```

2. Delete each checked name, one at a time:

   ```bash
   aws logs delete-log-group --region eu-west-1 --log-group-name "<name from step 1>"
   ```

3. Run step 1 again. Only log groups of other projects may remain.

Then add a note to the runbook "Teardown (dev)" section: after `cdk destroy`, list and delete the
stack's Lambda log groups the same way.

## Done when
- [ ] Step 3 output recorded here with the date.
- [ ] Runbook "Teardown (dev)" has the note.
- [ ] Owner checklist row 4.5 filled.

## Comments
- 2026-11-18: filed from the best-practices check. The check proposed this inside its ticket 70;
  the chief of staff filed it as 67. The check's own "ticket 67" (a runbook row per alarm) was done
  under D-115. Its token-age alarm and "leaked secret" runbook entry are not filed yet.
