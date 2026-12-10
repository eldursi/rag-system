# ADR-0008 - Grounding: a graceful refusal, a provisional threshold, an answerability judge

- **Status:** accepted. Rewritten 2026-11-27 to state the current rule.

## Rule today

**1 grounding gate.** Every answer path ends in `AnswerPolicy.finalise`, the only grounding check (D-49). It
calls `ApplyGuardrail` with a contextual-grounding policy. The call needs all 3 inputs: the source (evidence), the
query and the answer. Without the query, Bedrock rejects the call. The adapter
(`src/implementations/bedrock/guardrails-grounding.ts`) clamps the inputs to the eu-west-1 limits: query 1,000
characters, source 50,000, answer 5,000.

**A graceful refusal, not a block page.** A failed check returns `refused: true` with the standard refusal text.
The audit record keeps the trace event of each block, so we can tune the threshold. An honest refusal is better
than a confident guess.

**The threshold is provisional.** The code default is 0.7 (the `groundingThreshold` row,
`contracts/query-settings.ts`; context `groundingThreshold`, which production must set). Dev and production
run 0.6 (D-292, D-293). Nobody has calibrated either value. Calibration needs the owner's
golden set and pass marks (D-213, ticket 88).

**The non-answer check.** Grounding checks faithfulness. It passes a faithful non-answer such as "I couldn't
find this in the docs". So after grounding passes, `BedrockNonAnswerCheck` asks a model for 1 word: ANSWERED or
NO_ANSWER (Bedrock `Converse`).

- `AnswerPolicy` refuses only on an explicit NO_ANSWER. When unsure, the judge leans to ANSWERED.
- A NO_ANSWER turn counts as refused (`refused: true`, no citations), but the User reads the model's own reply, not
  `REFUSAL_TEXT` (D-294). A grounding refusal and an empty answer still return `REFUSAL_TEXT`.
- The judge fails open: if it is down, the grounded answer ships.
- Env `NON_ANSWER_CHECK=off` turns it off. Its model is context `nonAnswerCheckModelArn`, else `modelArn`.
- A minimum retrieval score cannot do this job: in-corpus and out-of-corpus top scores overlap on our corpus.

**The input-output guardrail.** A second guardrail runs in the generation call. It has no grounding filter, so
`AnswerPolicy` stays the only grounding check.

- On the question: prompt attack HIGH; content filters `SEXUAL` and `HATE` HIGH, `VIOLENCE`, `INSULTS` and
  `MISCONDUCT` MEDIUM. It has no topic policy.
- On the answer: it masks 6 PII types: `ADDRESS`, `PASSWORD`, `AWS_ACCESS_KEY`, `AWS_SECRET_KEY`,
  `CREDIT_DEBIT_CARD_NUMBER`, `UK_NATIONAL_INSURANCE_NUMBER`. Names, emails, phones and usernames stay visible.
- A blocked question is a refusal with `GUARDRAIL_BLOCK_TEXT` ("I can't help with this request."). The audit trace
  event is `guardrail-intervened/input`.

**The safeguard tier.** The grounding guardrail always runs on the Standard tier through the EU cross-Region
guardrail profile `eu.guardrail.v1:0`, with 1 filter, GROUNDING (amendment 2026-12-09, D-291). Context
`guardrailTier` (`classic` by default, or `standard`) sets the tier of the input-output guardrail only.

**Version fingerprints.** A change to the threshold, a message or the profile cuts a new grounding
`GuardrailVersion`. A change to the PII list, a filter strength or the tier cuts a new input-output `GuardrailVersion`.
`tests/architecture/guardrail-version.architecture.test.ts` pins both.

## Amendment 2026-12-02: freshness (moved from ADR-0002)

**Freshness.** Only the operator pause stops answers: it returns 503. A stale, unknown or
unreadable Source Watermark (the record of when a source last synced) does not refuse. Every answer and refusal
carries `index: { updatedAt, stale, partial }`:

- `updatedAt`: the oldest Source Watermark across the sources, or `null` if a source never synced.
- `stale`: true when `updatedAt` is `null` or older than context `indexWarnAfterHours` (default 48).
- `partial`: true when a source recorded items it could not update.

ADR-0002 is retired. Its release rule (1 release, the MVP) is [D-213](../decision-log.md#d-213). Its eval harness
rules are in `eval/AGENTS.md`. The stale-index rule is [D-75](../decision-log.md#d-75).

## Amendment 2026-12-04: grounding source of a follow-up (D-290)

The grounding source of a follow-up holds the passages the answer cites, including passages that earlier answered
turns of the same conversation cited and that the prompt carried again. The gate is unchanged: it grounds and
resolves exactly the cited passages. The 50,000-character limit and its accepted risk (D-289) stay.

## Amendment 2026-12-09: the grounding check runs on the Standard tier (D-291)

**Why.** On Classic, follow-up answers with a small reasoning step were refused ("1 week" said as "7 days": score
0.11). On dev, Standard passed them and still blocked every wrong or invented claim (11 cases,
`docs/research/grounding-standard-tier-2026-12-04.md`). AWS: Classic "does not support conversational use cases".

**How.** CloudFormation's `AWS::Bedrock::Guardrail` has no grounding tier property (checked 2026-12-09). So an
`AwsCustomResource` (`GroundingGuardrail`, `infra/constructs/query-guardrails.ts`) creates, updates and deletes the
grounding guardrail `rag-grounding-guardrail`. It is the only writer of that guardrail, and it sends the full policy,
`tierConfig` included, on create and on every update: AWS says an update without it resets the tier to Classic. It
installs the latest SDK, because the runtime SDK may drop the new field. The published version stays a native
`AWS::Bedrock::GuardrailVersion`. Move the guardrail back to a native resource when CloudFormation has the property.

**What stays.** Threshold 0.7 at D-291 time, provisional (production 0.6 since D-293). GROUNDING only: RELEVANCE waits for its own test. `AnswerPolicy.finalise`
is unchanged (rule 5). Grounding inputs (question, answer, cited passages) may be processed in eu-central-1,
eu-west-1, eu-west-3 or eu-north-1 (rule 1 holds: EU only).

**Amendment 2026-12-09 (D-292).** Dev runs threshold 0.6 through `--context groundingThreshold=0.6`. On the
Standard tier the scores seen are 1 (correct), 0 (wrong facts) and 0.6 (a hedged 2-step inference). AWS blocks
below the threshold, so 0.6 passes the hedged inference and every wrong fact still blocks. Production kept 0.7
until the company evaluation gave real scores. Calibration is still open.

**Amendment 2026-12-10 (D-293).** The owner chose Standard tier and threshold 0.6 for production, without company
evaluation scores. `deployment/production.json` sets 0.6. The code default stays 0.7.

**Amendment 2026-12-10 (D-294).** The owner chose to show the model's own reply when the Non-answer check says
NO_ANSWER. The turn still counts as refused in the response, the audit record and the evaluation. Citations are
dropped. A reply equal to `GUARDRAIL_BLOCK_TEXT` becomes `REFUSAL_TEXT`, because the frontend finds a guardrail block by text. The judge stays. `REFUSAL_TEXT` stays for grounding refusals and empty answers. The Conversation still
stores a refused turn with an empty answer and no sources.

## History

- First version: a moderate-high threshold, a graceful refusal, calibration later.
- 2026-06-23: live tests showed that grounding needs the query. The in-call agentic guardrail worked only on
  `CUSTOM` models.
- 2026-07-28: the answerability judge was added; a retrieval-score gate was rejected (D-24).
- 2026-11-18: `guardrailTier` and the input-output guardrail were added (D-99). The Classic grounding tier became a
  fact (D-106).
- 2026-11-25: the PII list lost `NAME`, then `EMAIL`, `PHONE` and `USERNAME`; 3 filters moved to MEDIUM (D-118,
  D-125). The agentic path was deleted (D-127).
- 2026-11-25: 3 denied topics were added, then removed after a trial blocked fair questions
  ([D-155](../decision-log.md#d-155)).
- 2026-11-27: `guardrail-version.architecture.test.ts` imports `IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE` from
  `src/implementations/bedrock/converse-generation.ts` (shared test helpers, [D-195](../decision-log.md#d-195)). The rule it
  pins is unchanged.
- 2026-12-09: the grounding guardrail moved to the Standard tier through an `AwsCustomResource` (D-291).
- 2026-12-09: dev runs threshold 0.6; production and the code default stay 0.7 (D-292).
- 2026-12-10: production runs the Standard tier at threshold 0.6; the code default stays 0.7 (D-293).
- 2026-12-10: a Non-answer check refusal shows the model's own reply, counted as refused (D-294).
