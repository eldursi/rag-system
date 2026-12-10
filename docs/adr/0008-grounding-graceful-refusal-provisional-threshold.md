# ADR-0008 - Every answer passes 1 grounding gate and a refusal is a normal reply

- **Status:** accepted
- **Date:** 2026-06-23
- **Decision:** Every answer path ends in `AnswerPolicy.finalise`, the only grounding check, which refuses an answer that the cited evidence does not support, at a provisional threshold, and which also runs a non-answer check.
- **Decided by:** owner

## Context

The system answers questions from internal documents. A model can write a confident answer that the retrieved
passages do not support. For an internal tool, an honest refusal costs less than a confident wrong answer.

Bedrock offers a contextual grounding check through `ApplyGuardrail`. It scores an answer against 3 inputs: the
source (the evidence), the query and the answer. Without the query, Bedrock rejects the call.

2 cases show that the grounding check alone is not enough:

- A faithful non-answer, such as "I couldn't find this in the docs", does not contradict the evidence, so grounding
  passes it.
- A follow-up answer with a small reasoning step, such as "1 week" said as "7 days", scored 0.11 on the Classic
  tier in a dev test, and the Classic tier refuses it. On dev, the Standard tier passed these answers and still blocked every wrong or invented
  claim (11 cases, in `docs/research/grounding-standard-tier-2026-12-04.md`). AWS states that Classic "does not
  support conversational use cases".

Nobody has calibrated the threshold. Calibration needs the owner's golden set and pass marks (D-213, ticket 88).

## Decision

**1 grounding gate.** Every answer path ends in `AnswerPolicy.finalise`, the only grounding check (D-49). It
calls `ApplyGuardrail` with a contextual-grounding policy and all 3 inputs. The adapter
(`src/implementations/bedrock/guardrails-grounding.ts`) clamps the inputs to the eu-west-1 limits: query 1,000
characters, source 50,000, answer 5,000. The grounding source of a follow-up holds the passages the answer cites,
including passages that earlier answered turns of the same conversation cited and that the prompt carried again.
The gate grounds and resolves exactly the cited passages. The 50,000-character limit has an accepted risk (D-289).

**A graceful refusal, not a block page.** A failed check returns `refused: true` with the standard refusal text
(`REFUSAL_TEXT`). The audit record keeps the trace event of each block, so we can tune the threshold.

**The threshold is provisional.** The code default is 0.7 (the `groundingThreshold` row,
`contracts/query-settings.ts`; context `groundingThreshold`, which production must set). Dev runs 0.6 through `--context groundingThreshold=0.6`; production runs 0.6 (D-292, D-293): the owner chose it without company evaluation scores. `deployment/production.json` sets 0.6.
On the Standard tier the scores seen are 1 (correct), 0 (wrong facts) and 0.6 (a hedged 2-step inference). AWS
blocks below the threshold, so 0.6 passes the hedged inference and every wrong fact still blocks.

**The Standard tier.** The grounding guardrail runs on the Standard tier through the EU cross-Region guardrail
profile `eu.guardrail.v1:0`, with 1 filter, GROUNDING. RELEVANCE waits for its own test. Grounding inputs
(question, answer, cited passages) can be processed in eu-central-1, eu-west-1, eu-west-3 or eu-north-1, so the
EU-only rule holds. Context `guardrailTier` (`classic` by default, or `standard`) sets the tier of the
input-output guardrail only.

CloudFormation's `AWS::Bedrock::Guardrail` has no grounding tier property. So an `AwsCustomResource`
(`GroundingGuardrail`, `infra/constructs/query-guardrails.ts`) creates, updates and deletes the grounding
guardrail `rag-grounding-guardrail`. It is the only writer of that guardrail, and it sends the full policy,
`tierConfig` included, on create and on every update: AWS says an update without it resets the tier to Classic.
It installs the latest SDK, because the runtime SDK can drop the new field. The published version is a native
`AWS::Bedrock::GuardrailVersion`. The guardrail must move to a native resource when CloudFormation has the property.

**The non-answer check.** After grounding passes, `BedrockNonAnswerCheck` asks a model for 1 word: ANSWERED or
NO_ANSWER (Bedrock `Converse`).

- `AnswerPolicy` refuses only on an explicit NO_ANSWER. When unsure, the judge returns ANSWERED.
- A NO_ANSWER turn counts as refused (`refused: true`, no citations) in the response, the audit record and the
  evaluation, but the user reads the model's own reply, not `REFUSAL_TEXT` (D-294). A reply equal to
  `GUARDRAIL_BLOCK_TEXT` becomes `REFUSAL_TEXT`, because the frontend finds a guardrail block by text. A grounding
  refusal and an empty answer return `REFUSAL_TEXT`. The Conversation stores a refused turn with an empty answer
  and no sources.
- The judge fails open: if it is down, the system returns the grounded answer.
- Env `NON_ANSWER_CHECK=off` turns it off. Its model is context `nonAnswerCheckModelArn`, else `modelArn`.

**The input-output guardrail.** A second guardrail runs in the generation call. It has no grounding filter, so
`AnswerPolicy` stays the only grounding check.

- On the question: prompt attack HIGH; content filters `SEXUAL` and `HATE` HIGH, `VIOLENCE`, `INSULTS` and
  `MISCONDUCT` MEDIUM. It has no topic policy.
- On the answer: it masks 6 PII types: `ADDRESS`, `PASSWORD`, `AWS_ACCESS_KEY`, `AWS_SECRET_KEY`,
  `CREDIT_DEBIT_CARD_NUMBER`, `UK_NATIONAL_INSURANCE_NUMBER`. Names, emails, phones and usernames stay visible.
- A blocked question is a refusal with `GUARDRAIL_BLOCK_TEXT` ("I can't help with this request."). The audit trace
  event is `guardrail-intervened/input`.

**Version fingerprints.** A change to the threshold, a message or the profile cuts a new grounding
`GuardrailVersion`. A change to the PII list, a filter strength or the tier cuts a new input-output
`GuardrailVersion`. `tests/architecture/guardrail-version.architecture.test.ts` pins both. It imports
`IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE` from `src/implementations/bedrock/converse-generation.ts` (D-195).

**Freshness.** Only the operator pause stops answers: it returns 503. A stale, unknown or unreadable Source
Watermark (the record of when a source last synced) does not refuse. Every answer and refusal carries
`index: { updatedAt, stale, partial }`:

- `updatedAt`: the oldest Source Watermark across the sources, or `null` if a source never synced.
- `stale`: true when `updatedAt` is `null` or older than context `indexWarnAfterHours` (default 48).
- `partial`: true when a source recorded items it could not update.

The stale-index rule is [D-75](../decision-log.md#d-75). The release rule (1 release, the MVP) is
[D-213](../decision-log.md#d-213). The eval harness rules are in `eval/AGENTS.md`.

We considered a minimum retrieval score as the answerability gate. We did not choose it because in-corpus and
out-of-corpus top scores overlap on our corpus (D-24).

We considered denied topics in the input-output guardrail. We did not choose them because a trial blocked fair
questions ([D-155](../decision-log.md#d-155)).

## Consequences

- **An honest refusal replaces a confident guess.** Some correct answers are refused when the score falls below
  the threshold.
- **The threshold has no calibrated value.** The values 0.7 and 0.6 stay provisional until the owner supplies the
  golden set and pass marks.
- **The non-answer check adds 1 model call per grounded answer** (none when `NON_ANSWER_CHECK=off`) and fails open,
  so during an outage the system returns the grounded answer.
- **The grounding guardrail has 1 writer, a custom resource.** Its policy must always carry `tierConfig`.
- We revisit this decision when the company evaluation gives real scores, or when CloudFormation gets a grounding
  tier property.
