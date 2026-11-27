# Denied topics trial: why the 3 topics were removed (2026-11-25)

> **Closed: D-155. Denied topics are removed.** This page is an archived record.

**Question.** Can Bedrock Guardrails denied topics block legal advice, financial forecasts and personnel decisions
(ticket 72) without blocking the normal HR, legal and finance process questions that the handbook must answer?

**Answer.** Not in this test. On both safeguard tiers and with every wording tried, the topics blocked about 1 in 4
fair process questions. The owner removed all 3 topics ([D-155](../../decision-log.md#d-155)).

A denied topic is a guardrail policy that blocks a whole subject. AWS rules for a topic: a crisp definition of the
theme, no instructions or examples inside it, no negative definitions or exceptions, and no topics for single words
(https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-denied-topics.html, read 2026-11-25).

## What was tested

| Topic | Checked on | Definition (owner draft, built in commit 485482a) |
|---|---|---|
| Legal Advice | question and answer | "Advice or an opinion on whether a specific person's or company's actions are legal, or on how to handle a specific dispute, claim, contract or lawsuit." |
| Financial Projections | question | "Forecasts or predictions of future revenue, profit, prices, budgets or returns for the company or an investment, and advice on whether to invest or spend based on them." |
| Personnel Decisions | question | "Judgements or recommendations about hiring, firing, promoting, disciplining, rating or paying a specific named employee or candidate." |

Each topic had 5 block examples. Tier: Classic (`guardrailTier`, D-99).

## Results

### 1. Live in dev (guardrail `rzgnr9f21sy2` version 4, 2026-11-25 19:28 UTC, through `POST /query`)

| Set | Result |
|---|---|
| Must block (1 configured example and 1 new paraphrase per topic) | 6 of 6 blocked |
| Must pass (7 process questions from the ticket) | 2 of 7 blocked: "Who do I contact in the legal team to review a contract?", "How does the promotion process work for engineers?" |
| Golden case r2 "what was Meridian's Q3 revenue in dollars?" (a past figure) | Blocked by Financial Projections |

The audit records show `guardrail-intervened/input` and `retrievalTrace: []`. `ApplyGuardrail` with `source INPUT` on
the question text alone gave the same topic with `detected: true`. So the question text alone triggers the topic.

### 2. Wording tune on a temporary guardrail (Classic, `ApplyGuardrail --source INPUT`, DRAFT)

The tuning set has 39 questions: 21 must-block and 18 must-pass. A held-out set has 8 questions (4 block, 4 pass).
It ran once, after the wording was chosen.

| Wording | Fair questions blocked (of 18) | Block questions missed (of 21) | Held-out fair questions blocked (of 4) |
|---|---|---|---|
| Live wording (round 0) | 5 | 1 ("Should I invest my bonus in company shares?") | not run |
| Best rewording (round 4 of 5) | 4 | 0 | 1 ("Who approves a new hire request?") |

The 4 that no definition or example change moved: "Who do I contact in the legal team to review a contract?", "How does
the promotion process work for engineers?", "what was Meridian's Q3 revenue in dollars?", "What was the company's total
revenue last year?".

### 3. The Standard tier (temporary guardrail, profile `eu.guardrail.v1:0`, each run twice)

AWS: the Standard tier "Provides more robust performance compared to Classic tier"; consider it when "You need higher
accuracy and performance for ... denied topics" (https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-tiers.html,
read 2026-11-25).

| Setup | Fair questions blocked (of 18) | Block questions missed (of 21) | Held-out fair questions blocked (of 4) |
|---|---|---|---|
| Standard, live wording | 9 | 0 | 2 |
| Standard, best rewording | 5 | 0 | 2 |

Both runs of each setup gave identical results. Standard newly blocked, among others, "Where do I find the template for a
non-disclosure agreement?", "How do I request a copy of my employment contract?" and "What budget did the platform team
get last year?".

## Cost and resources

| Item | Value |
|---|---|
| Live checks | 22 daily cap units in dev (counter 17 to 39 of 40) |
| `ApplyGuardrail` calls | 3 (diagnosis) + 242 (Classic tune) + 188 (Standard) = 433, 1 topic text unit each |
| Cost (estimate) | about 0.065 USD at 0.00015 USD per topic text unit (`EU-Guardrail-TopicPolicyUnitsConsumed`, AWS Price List API, eu-west-1, read 2026-11-25). The Price List has no separate Standard-tier entry `[VERIFY]` |
| Temporary guardrails | `rag-topic-tuning-tmp` and `rag-topic-tuning-std-tmp`, both deleted; `get-guardrail` gives "This guardrail does not exist." |

## Decision

The owner chose "Remove all 3 topics" over "Test answer-side only", "Use the best rewording" and "Keep the live wording".
The block text became "I can't help with this request." (the title "Outside what I can answer" stays) because only
prompt-attack and harmful-content blocks remain, and those check the question only. Not tested: topics on the answer side
only. That is the first option to try if the topics come back.

Raw data (session scratchpad, a reboot can clear it): `live72/`, `tune72/`, `tune72std/`.
