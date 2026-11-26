# 64 — Require TLS 1.2 on the API, and decide edge or regional

Status: ready-for-human (built, D-169; open: the dev deploy proof, deployer)
Blocked by: none
Plan row: AWS best-practices check 2026-11-18 (`docs/aws-best-practices-2026-11-18.md`), section 4 item 2; rows SEC09-BP02, EU residency, PERF04
Spec: ../spec.md (Implementation Decisions)

## What to build
TLS is the encryption on an HTTPS connection; 1.0 and 1.1 are old versions with known weaknesses.
Live on 2026-11-18, the REST API had `securityPolicy: TLS_1_0` and endpoint type `EDGE`. An
edge-optimized endpoint ends the caller's TLS connection at the nearest CloudFront location,
which can be outside the EU for a caller outside the EU. A regional endpoint ends it in
eu-west-1.

1. `[VERIFY]` in the API Gateway documentation whether an edge-optimized API's default
   `execute-api` endpoint accepts a TLS 1.2 security policy, or whether the policy applies only to
   a custom domain name. Record the doc URL here.
2. Decide the endpoint type, with alternatives and evidence in a decision-log entry:
   - Keep `EDGE`. Only valid if step 1 shows TLS 1.2 is possible on it.
   - Switch to `REGIONAL` (`endpointTypes` on the `RestApi` in `infra/constructs/query-api-construct.ts`).
     It keeps TLS in eu-west-1 and removes a CloudFront hop for callers already in the EU.
     `[VERIFY]` in dev whether the invoke URL changes; Backstage holds that URL, so a change is an
     operator step.
3. Set the TLS 1.2 security policy in `query-api-construct.ts`, test first in
   `tests/fitness/query-api.fitness.test.ts`.

## Done when
- [x] A test asserts the API's security policy is TLS 1.2, and the endpoint type chosen.
- [ ] Decision-log entry with the step 1 evidence and the URL-change result from dev.
- [x] A runbook or `DEPLOYER.md` note if the invoke URL changes.

## Comments
- 2026-11-18: filed from the best-practices check. Status `needs-triage` because step 1 is unproven.
- 2026-11-26 (owner): "TLS 1.2 + REGIONAL". Switch the endpoint type to `REGIONAL` and set the TLS 1.2
  security policy. The invoke URL changes, so the deployer updates the Backstage URL after the deploy
  (the `DEPLOYER.md` note in Done when is required).
- 2026-11-26: AWS docs refuse an update from `TLS_1_0` to legacy `TLS_1_2`. Owner chose the enhanced
  `SecurityPolicy_TLS13_1_2_2021_06` with endpoint access mode `BASIC`. Built (D-169). Open: the dev deploy proof
  and the URL check (the decision-log box stays open until then).
