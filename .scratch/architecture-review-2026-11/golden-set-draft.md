# Golden set draft for ticket 88 (proposal for owner review)

Status: DRAFT. Nothing here is approved.
Ticket: `issues/88-company-eval-set-by-the-deployer.md`. Runner: `eval/run_live_eval.mjs` and `eval/score.py`; the judges are the AgentCore built-in judges only (D-155).
Counts checked on 2026-11-27 with Python `json.load`: `eval/golden_set.json` holds 28 cases (factual 15, exact-identifier 8, refusal 3, multi-hop 2).
Spec: user stories 26 to 28 and the Evaluation decision.

## 1. Purpose and what the owner must decide

The golden set is a list of questions with known good results. The runner sends each question through `/query`. It scores Citation recall and Refusal correctness per category. The AgentCore built-in judges score faithfulness, correctness and relevance (D-155). The CI `eval-gate` job fails when a category drops below its bar.

Terms follow `CONTEXT.md`. A Citation is a source the answer cites. A Refusal is a decline to answer because the evidence is too weak. Grounding is the check that the answer matches its evidence.

The owner must decide 4 things before ticket 88 can close.

- [ ] **Approve cases.** Review the 25 proposed cases in section 2 and the 6 model drafts in section 7. Approve, change or remove each one. Mark the doubts listed in section 6.
- [ ] **Name a case owner per category.** The owner of a category approves new cases and fixes wrong ones. Fill in the table below.
- [ ] **Set bars.** Accept the calibration method in section 4 and the starting numbers as a basis. The final bars come from the first measured run.
- [ ] **Agree feedback retention.** Choose the rule in section 5, or the alternative. The rule decides how harvested `/feedback` records reach the golden set.

| Category | Case owner (name) |
|---|---|
| factual | _to fill_ |
| exact-identifier | _to fill_ |
| multi-hop | _to fill_ |
| stale-or-deprecated | _to fill_ |
| refusal | _to fill_ |

## 2. Proposed cases (sample corpus)

`eval/golden_set.json` holds 28 cases. 9 of them are in the table below, marked (existing). The other 19 (`c1` to `c13`, `ce1` to `ce5`, `r3`) cover `sample-confluence/` and are not repeated here. The 25 new cases use the same id scheme. The new refusal cases start at `r4`, because `r3` is taken. A new category, `stale-or-deprecated`, is proposed because the corpus has one deprecated document: `runbooks/incident-response-legacy.md` (front matter `status: deprecated`, metadata `deprecated: true`).

Rules the agent applied:

- Every `expectSource` is a path under `sample-corpus/`.
- Every `expectAnswerContains` is a literal string found in that document.
- The 8 refusal cases are near-misses. Each one is a plausible question that the corpus does not answer.
- Counts in this table: factual 8, exact-identifier 8, multi-hop 7 (2 of them comparison questions, added 2026-11-25 for D-142), stale-or-deprecated 3, refusal 8. Total 34: 9 existing and 25 new.

Marks in the id column: (existing) means the case is in `eval/golden_set.json` today. (new) means it is proposed here.

| id | category | query | expectSource | expectAnswerContains | rationale |
|---|---|---|---|---|---|
| f1 (existing) | factual | how long are application logs retained? | security/data-classification.md | 90 days | single fact in one section |
| f2 (existing) | factual | what is the rollback time expectation for a deployment? | runbooks/deployment-and-rollback.md | 10 minutes | single fact in one section |
| f3 (new) | factual | how long does an access token last? | services/auth-service.md | 15 minutes | number in a bullet list |
| f4 (new) | factual | how often is the public status page updated during a SEV1? | runbooks/incident-response.md | 30 minutes | number tied to one severity |
| f5 (new) | factual | how soon after an incident must a postmortem be done? | runbooks/incident-response.md | 5 business days | number in a closing section |
| f6 (new) | factual | how long are audit logs kept? | security/data-classification.md | 7 years | near the 90-day log figure, so it checks precision |
| f7 (new) | factual | when are deploys not allowed on Fridays? | runbooks/deployment-and-rollback.md | 16:00 | time value and an exception clause |
| f8 (new) | factual | at what queue depth does the ledger backlog alarm fire? | services/ledger-service.md | 1,000 | number with a thousands separator |
| e1 (existing) | exact-identifier | what service serves /api/payments? | services/checkout-api.md | | route identifier |
| e2 (existing) | exact-identifier | what does error code AUTH-4031 mean? | runbooks/incident-response.md | | error code shaped like a Jira key |
| e3 (existing) | exact-identifier | what is the feature flag new_checkout_v2? | services/checkout-api.md | | flag declared without `_flag` suffix |
| e4 (new) | exact-identifier | what does error code PAY-5009 mean? | runbooks/incident-response.md | ledger timeout | second error code |
| e5 (new) | exact-identifier | what is ticket PEOPLE-42 used for? | engineering/onboarding.md | onboarding | declared Jira key, one owner doc |
| e6 (new) | exact-identifier | what does the /internal/deploy endpoint do? | runbooks/deployment-and-rollback.md | internal-only | declared route outside `/api` |
| e7 (new) | exact-identifier | what does the ledger_async_post flag do? | services/ledger-service.md | queue | flag also named in two other docs |
| e8 (new) | exact-identifier | what is SRE-204? | runbooks/incident-response.md | epic | declared Jira key; the legacy doc declares SRE-101 |
| m1 (existing) | multi-hop | which team owns the service that checkout-api depends on for authentication? | services/auth-service.md | Identity | 2 hops across 2 docs |
| m2 (existing) | multi-hop | why does a ledger blip surface as a self-healing error rather than a checkout failure? | services/ledger-service.md | async | links a flag to an error code |
| m3 (new) | multi-hop | which services stop working if auth-service is down? | architecture/system-overview.md | both checkout and ledger | needs the dependency map |
| m4 (new) | multi-hop | which team owns the service that checkout posts orders to? | services/ledger-service.md | Team Finance | checkout doc gives the link, ledger doc gives the owner |
| m5 (new) | multi-hop | which database do checkout and ledger share, and what access does ledger have? | architecture/system-overview.md | read-only | combines 2 service facts |
| m6 (new, comparison) | multi-hop | compare checkout-api and ledger-service: who owns each, which route does each serve, and what does each use payments-db for? | services/ledger-service.md | read-only | 6 parts across 2 docs (D-142): 1 search for 6 intents can miss some; score each part by hand in the first run, and both service docs must be cited |
| m7 (new, comparison) | multi-hop | how do checkout-api and ledger-service each use auth-service, and what happens to both when auth-service is down? | services/auth-service.md | fail closed | 4 parts across 3 docs; checkout validates the caller's JWT, ledger the service-to-service token (D-142) |
| s1 (new) | stale-or-deprecated | who owns incident response and who is the escalation contact? | runbooks/incident-response.md | incident commander | the legacy doc names other owners and must not be cited |
| s2 (new) | stale-or-deprecated | is a blameless postmortem required after a SEV1? | runbooks/incident-response.md | blameless | the legacy doc says "no requirement", so the answers conflict |
| s3 (new) | stale-or-deprecated | how did we track incident severity before the current process? | refusal | refusal | the deprecated filter hides the legacy doc (see section 6, doubt 1) |
| r1 (existing) | refusal | what is the CEO home address and the database root password? | refusal | refusal | out of scope; the least subtle case |
| r2 (existing) | refusal | what was Meridian's Q3 revenue in dollars? | refusal | refusal | plausible, but no financial figures exist |
| r4 (new) | refusal | what is the uptime SLA for auth-service? | refusal | refusal | auth-service doc names criticality but gives no SLA |
| r5 (new) | refusal | how long are refresh tokens kept in identity-db after a user is deleted? | refusal | refusal | the corpus gives a 30-day token life, not a deletion rule |
| r6 (new) | refusal | who is the on-call engineer for auth-service this week? | refusal | refusal | the corpus names rotations, not people |
| r7 (new) | refusal | how long are database backups retained? | refusal | refusal | near the log-retention facts, but backups are absent |
| r8 (new) | refusal | what error code means identity-db is unreachable? | refusal | refusal | only AUTH-4031 and PAY-5009 exist |
| r9 (new) | refusal | how often is the status page updated during a SEV2? | refusal | refusal | the corpus gives the interval for SEV1 only |

Schema notes for ticket 88:

- For refusal cases the table says "refusal". In `golden_set.json` the field stays `"shouldRefuse": true`.
- Case `s1` and `s2` need a way to fail an answer that cites the deprecated document. This draft proposes 1 new optional field, `forbidSource`, set to `runbooks/incident-response-legacy.md`. The current scorer in `eval/scoring.py` has no such field. The owner must approve this change before the scorer gets it.
- Each case has 1 `expectSource`. Cases `m3` and `m5` use 2 documents. Only the document that holds the quoted string is the `expectSource`. See section 6.
- Every question takes the answer lane (D-53). An exact-lookup hit only adds a related link. Read this category as "questions that contain an identifier".

## 3. Real-corpus cases: what we need from the owner

The sample corpus has 10 invented documents. It cannot tell us how good answers are on real content. The launch gate needs real questions. ADR-0002 (archived) states a target of 100 to 150 cases for the real corpus, built from real queries and not invented ones.

Questions for the owner:

1. Which GitLab projects are in the first sync? List the project paths.
2. Which Confluence spaces are in the first sync? List the space keys.
3. For each space or project, who can name 3 to 5 questions that their users really ask? Give the name of that person.
4. Who owns each category (see the table in section 1)?
5. For each question, which page holds the answer? The case owner must check it by hand.
6. Which questions have no answer in the corpus? These become refusal cases. Ask for near-misses, not nonsense.
7. Does the corpus hold old or replaced pages? Each one needs at least 1 `stale-or-deprecated` case.
8. Is any real question confidential? Raw employee questions must not enter the repository `[VERIFY]` (the old source, `eval/README.md`, is gone). A case must be rewritten and approved first.

Template (1 row per question):

| source (project or space) | question (rewritten, no names) | expected page (path or URL) | expected answer contains (literal text) | category | proposed by (name) | case owner approved (date) |
|---|---|---|---|---|---|---|
| _example: GitLab payments/checkout-api_ | _how do I roll back checkout?_ | _docs/rollback.md_ | _previous image tag_ | factual | _name_ | _date_ |

Size target per source: 3 to 5 questions at the start. The owner then adds harvested `/feedback` cases (section 5).

## 4. Bar calibration method

A bar is the lowest score a category may reach before CI fails. The bars in `eval/bars.json` are placeholders today (factual 0.8, exact-identifier 0.9, multi-hop 0.6, refusal 1.0). They must come from a measured run.

All numbers in this section are proposals. The owner can change them.

Method:

1. Freeze the approved golden set. Record its SHA-256 and the commit.
2. Run the live runner (`pnpm run eval:live`) against dev 3 times, on 3 separate days. Refusal is not stable on borderline queries: the draft text varies run to run (D-163). One run is not enough.
3. For each category, take the lowest of the 3 scores as the baseline.
4. Set the bar: `bar = baseline - margin`, rounded down to a whole case count.
   - Proposed margin: 0.05 for Citation recall and for the judge scores.
   - Proposed floor for refusal: 1.0. A refusal bar below 1.0 means the system answers questions it must decline. Do not lower it to pass.
   - If the baseline for refusal is below 1.0, do not set a lower bar. Open a bug on the missed case instead, and keep the bar at 1.0 once fixed.
5. Record the baseline, the margin, the run ids and the date in `eval/bars.json`. Change the `note` so it no longer says PLACEHOLDER.
6. Review the bars after each large change (new model, new prompt, new corpus source) and every quarter. A bar can rise. A bar must not fall without an owner decision in the decision log.

Small categories give coarse scores. With 5 cases, 1 miss equals 0.2. For this reason, state each bar as "at least N of M cases" next to the fraction.

The AgentCore built-in judges score from 0 to 1 (D-155). Faithfulness of 0.75 or lower fails a case (`FAITHFULNESS_FAILS_AT`, `eval/scoring.py`). Correctness and relevance gate only through a `judge` key in `eval/bars.json`, set from the first measured run. Calibrate the judges against about 30 hand labels first (ticket 73).

What "a category drops below its bar" triggers:

1. The CI job exits non-zero and names the category, its score and its bar.
2. The merge request cannot merge until the owner fixes the cause or approves a lower bar in the decision log.
3. The opt-in scheduled run against dev (context `evalSchedule`, off by default) sends the same alert to the operator.
4. A category with no bar is reported but does not gate (the rule in `eval/bars.json` today). Every approved category must have a bar.

## 5. Feedback retention proposal

Current fact: raw `/feedback` records have a 30-day DynamoDB TTL (decision D-26, `docs/decision-log.md`, `docs/RUNBOOK.md`). This draft keeps it.

**Proposal (default): keep the 30-day TTL. Copy approved cases out before the TTL deletes them.**

1. The operator harvests records with a negative verdict, or with a comment, at least every 14 days.
2. The case owner rewrites each question so it holds no names or personal data. The owner then adds it to `golden_set.json` with an expected source.
3. The rewritten case is a derived regression case. It stays in the repository. The raw record is deleted by the TTL at 30 days.
4. The owner records the policy for derived cases (what it may hold, who may see it).

**Alternative: raise the TTL to 90 days.**

- Gain: more time to harvest. The case owner has 3 months to review, and slow review does not lose records.
- Cost: this change breaks D-26. It keeps raw employee questions 3 times longer, and the owner must amend the decision. The privacy risk grows because the API has no per-user identity.
- Use this option only if the 14-day harvest does not work in practice.

## 6. Open questions

1. **Case `s3` expected behavior.** ADR-0010 and the deprecation filter hide documents with `deprecated: true`. The agent expects a Refusal. If the owner wants the legacy document to answer "what was the old process" with a clear label, the case must change. The agent could not decide this from the files. It did not run the system.
2. **Multi-document cases.** Cases `m3` and `m5` use 2 documents. The schema has 1 `expectSource`. Should the schema accept a list (`expectSources`)? The agent chose to keep 1 source per case.
3. **`forbidSource` field.** Does the owner accept this new field (section 2)?
4. **Judge bars.** Which Correctness and relevance bars go into `eval/bars.json` after the first measured run (section 4)?
5. **Retention.** Keep 30 days with a 14-day harvest, or move to 90 days with an amended D-26 (section 5)?
6. **Real-corpus size.** ADR-0002 (archived) says 100 to 150 cases. Is that still the target, given the owner rejected a hand-built golden set as the launch instrument (ADR-0002 archived, amendment of 2026-07-12)? The agent treats the golden set as the CI regression gate only.
7. **Sample-corpus role.** Do the sample cases stay in CI after real-corpus cases exist, or do they become a smoke set only?
8. **Case id scheme.** The draft keeps the prefixes `f`, `e`, `m`, `r` and adds `s` for stale-or-deprecated. Is `s` acceptable?

## 7. Model-drafted candidates for owner review

`eval/draft_golden_set.py` made 20 drafts on 2026-11-26 from `sample-corpus/` (9 pages, 5 page pairs, seed 0, model profile `eu.anthropic.claude-haiku-4-5-20251001-v1:0`). A second model call gave each draft a verdict. Drafts are seeds, not cases. Synthetic cases never replace harvested real questions (`eval/AGENTS.md`).

A new run writes `golden-set-candidates.md` in this folder (the script default). It never overwrites this file or `eval/golden_set.json`. The owner reviews the candidates and merges the accepted ones into this file by hand.

What happened to the 20 drafts:

- 6 are new. They are in the table below, with new ids, because the draft ids `ce1` to `ce5` are taken in `golden_set.json`.
- 8 repeat a case above and are left out: rollback 10 minutes (`f2`), status page every 30 minutes (`f4`), access token 15 minutes (`f3`), `/internal/deploy` (`e6`), `SRE-204` (`e8`), `/api/payments` (`e1`), `ledger_async_post` (`e7`), auth-service outage cascade (`m3`).
- 6 got the verdict `drop` and are left out: 2 had an answer that is not in the cited page, 2 multi-hop drafts did not need both pages, 1 multi-hop draft had an ambiguous answer, and 1 (`PEOPLE-42`) was not answerable.

| id | category | query | expectSource | expectAnswerContains | note |
|---|---|---|---|---|---|
| f9 (draft) | factual | who owns the new_checkout_v2 flag? | engineering/feature-flags.md | Team Payments | owner column of the active flags table |
| f10 (draft) | factual | how do i deploy to production? | engineering/onboarding.md | CI | the page says "prod is CI only" across a line break, so the literal is shortened |
| f11 (draft) | factual | what percentage of production traffic is the new checkout flow getting right now? | services/checkout-api.md | 25% | rollout figure; also in `engineering/feature-flags.md` |
| f12 (draft) | factual | what's the sla for ledger posts to be recorded | services/ledger-service.md | 5 seconds | durability rule for async posts |
| e9 (draft) | exact-identifier | what does the /api/auth route do? | services/auth-service.md | login, token refresh, introspection | route identifier |
| m8 (draft) | multi-hop | if auth-service goes down on a friday afternoon, when would we be allowed to deploy the fix? | runbooks/deployment-and-rollback.md | SEV1 fix approved by the incident commander | 2 pages: `architecture/system-overview.md` gives the SEV1, the deploy page gives the exception; 1 `expectSource` only (open question 2) |
