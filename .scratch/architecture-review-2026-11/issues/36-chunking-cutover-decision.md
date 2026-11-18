# 36 — Chunking cutover decision

Status: ready-for-human
Blocked by: 17
Plan row: R21 (cutover)
Spec: ../spec.md

## What to build
The owner reviews the A/B result from ticket 17 and decides: switch retrieval to the sectioned Knowledge Base, or keep fixed chunking. On "switch", an agent then changes the Knowledge Base id, keeps the old Knowledge Base for one soak period, and deletes it afterwards.

## Done when
- [ ] Owner's written decision recorded in `docs/decision-log.md` with the A/B numbers.
- [ ] If switched: retrieval uses the sectioned Knowledge Base; the old one is deleted after the soak; green checkpoint.

## Test seam
Quality (eval) + infrastructure.

## Comments
