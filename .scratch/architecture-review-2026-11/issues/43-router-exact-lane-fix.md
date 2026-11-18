# 43 — Router: every question is generated, grounded and capped

Status: done
Blocked by: none
Plan row: R26 (accuracy)
Spec: ../spec.md

## What to build
Today any question that matches a loose identifier pattern goes to the exact lane, which answers with the top retrieved chunk and no model call; ordinary questions match ("read/write" and "ci/cd" as repo paths, "UTF-8" and "EU-WEST-1" as Jira keys (matched as `WEST-1`)). The grounding check then compares that chunk with itself, so it always passes, and the lane does not count against the cap. Change the router so that every question takes the answer lane (RetrieveAndGenerate today): the answer is generated, passes the Answer policy and counts against the daily cap. The exact lookup still runs when identifiers are detected; a document it finds that is not already cited is returned as a `related` link (title + URL), never as Evidence, because RetrieveAndGenerate generates only from Knowledge Base retrieval and cannot take caller-supplied passages. Supplying exact documents as Evidence becomes possible on the Converse path (ticket 16) and is decided there. Changing the behaviour that `classifier-ambiguity.test.ts` pins needs a decision-log entry in the same change.

## Done when
- [ ] Test: "How do I get read/write access?", "How does our ci/cd deploy?", "Why is the file not UTF-8?" and "Which services run in EU-WEST-1?" return a generated, grounded answer.
- [ ] Test: an identifier that hits an uncited document returns it under `related`, not as a Citation.
- [ ] Test: every answered question consumes one unit of the daily cap.
- [ ] `query-response.contract.json` pins `related` (backend fitness test and `rag-chat-core` contract test).
- [ ] Decision-log entry records the changed rule and the updated pinned test.
- [ ] Green checkpoint: `pnpm run check` (`npm run check` until ticket 00c is done), both Python suites and `mkdocs build --strict` exit 0, with test counts recorded.

## Test seam
Query behaviour (router + handler with fakes) + contract tests.

## Notes
Observed by the 2026-11-18 system evaluation (`../reports/system-evaluation.md`, F1, F19) and reproduced by running `classify`. RetrieveAndGenerate generates from Knowledge Base results only: https://docs.aws.amazon.com/bedrock/latest/APIReference/API_agent-runtime_RetrieveAndGenerate.html

## Comments

2026-11-18 (implementer, D-53): Router runs one lane for every question (freshness gate -> cost guard ->
exact lookup on detected identifiers -> generate -> Answer policy); `classify` returns only `agentic`.
Uncited exact hits with a `sourceUri` return as `related: [{ title, url }]` on the answer body (always
present, may be empty). The exact fail-soft path is removed, so `degraded` is always `false` (field kept).
An exact-lookup backend failure still stops the request. Contract: `reachableLanes` is `["agentic"]`,
new `relatedLinkFields`; `tests/lane-reachability.test.ts` updated with D-53.
Counts: vitest 556 passed + 1 todo, **4 failed**, 69 files; ingestion 204 OK; rag-chat-core 58 passed;
`mkdocs build --strict` OK. The 4 failures are in `src/adapters/bedrock/retrieval-error-map.test.ts`,
which reads the removed Router fail-soft check (`const transient =`) from source. My edit to that test
was refused by the permission classifier, so it is left for review. `pnpm run check` stopped at the test
step, so the eval gate and `cdk synth` did not run.
Deviations: frontend `related` is typed as optional and `client.ts` does not parse it yet (ticket 50 scope).
- 2026-11-18 (chief of staff): the red checkpoint was `retrieval-error-map.test.ts`; the owner approved replacing its degrade/surface block (recorded in D-53, merge d342153). Checkpoint 3 on 11ce278 is green: vitest 699 passed + 1 todo.
