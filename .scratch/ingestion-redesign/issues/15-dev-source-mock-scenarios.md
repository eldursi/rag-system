# 15 - Dev source mock scenarios

Status: ready-for-agent
Blocked by: 03
Spec: ../spec.md (sections 4 K13, 6 item 7; RQ-111; RD-16)

## What to build
`infra/lambdas/source-mock/index.ts` is static: 1 project, 1 space, no compare, no labels, no change. Extend it for dev only (context `sourceMock=true`; a production build already refuses it). The dev test must change the content between runs.
- Scenario state: a JSON object read from an environment variable `MOCK_SCENARIO` (the test updates it with `aws lambda update-function-configuration`) or from a small S3 object under `live-test/mock-scenario.json`. Choose the env variable unless it exceeds 4 KB, then S3 (say which in Comments).
- It must support: change a file's text; delete a file; rename a file (GitLab compare with `renamed_file`); a new HEAD SHA; a `compare_timeout` answer; a Confluence page version bump; a `Retry-After` on a label request; a title change; a page deleted; a `deprecated` label added and removed (label listing with `Link` pagination); a file with bytes that are not UTF-8; 1 document that answers 500 on every read, and a later change that makes it readable again (a new commit with a new blob id); the existing latency and `Retry-After` switches.
- It answers only the calls the clients make (`ingestion/sources/gitlab-client.ts`, `confluence-client.ts`), keeps ignoring credentials.
- Tests: a unit test of the handler with `HttpEvent` objects for each switch above, and a test that the clients of ticket 03 parse its answers.

## Done when
- [ ] Each switch above has a unit test of the mock's answer, and the real clients parse it.
- [ ] The mock still builds into the dev stack (`./scripts/deploy-dev.sh` preview).
- [ ] The README or header comment of the mock lists the switches and how to set them.
- [ ] Green checkpoint with test counts.

## Test seam
Handler unit tests; the real clients over a fake `fetch` that calls the mock handler.

## Comments
