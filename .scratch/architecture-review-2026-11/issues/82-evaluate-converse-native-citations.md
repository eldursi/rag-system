# 82 - Evaluate Converse native citations against our own Citation markers

Status: needs-triage
Blocked by: none
Plan row: owner question 2026-12-03 (not in the R1-R27 plan)
Spec: ../spec.md (Answering)

## Question and why
Should the answer path use the Converse native Citations (`CitationsConfig` on a content block, which returns
`CitationsContentBlock`) instead of our `[n]` markers? The owner asked on 2026-12-03, after we found that Converse has
this option ([Citations API for Claude models](https://aws.amazon.com/about-aws/whats-new/2025/06/citations-api-pdf-claude-models-amazon-bedrock/), June 2025).

Today `ConverseGeneration` (`src/implementations/bedrock/converse-generation.ts`) sends the Passages as numbered text.
The model writes `[n]` markers. `parseCitationMarkers` checks them, and `AnswerPolicy.finalise`
(`src/modules/answering/answer-policy.ts`) refuses an Answer with no valid Citation. Rationale:
`docs/system/architecture.md`, "Why our code checks citations" (Stage 7), and D-209 (marker edge cases in code).
This ticket is a study and a spike. It changes no production code.

## Facts from AWS docs (checked 2026-12-03)
- **Request.** 2 input blocks take `citations: { enabled: true }`:
  - `document` ([DocumentBlock](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_DocumentBlock.html)):
    `name`, `source`, optional `context` and `format`. `source` is `text`, `bytes`, `s3Location` or `content`, an array
    of blocks ([DocumentSource](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_DocumentSource.html)).
  - `searchResult` ([SearchResultBlock](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_SearchResultBlock.html)):
    `source`, `title`, `content`. AWS calls it the block for "retrieved content". This matches our Passages best.
- **Response.** A `citationsContent` block ([ContentBlock](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_ContentBlock.html))
  holds `content` (generated text) and `citations`
  ([CitationsContentBlock](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_CitationsContentBlock.html)).
  Each [Citation](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_Citation.html) has `title`, `source`,
  `sourceContent` and a `location`. The location is 1 of `documentChar`, `documentChunk`, `documentPage`,
  `searchResultLocation` or `web` ([CitationLocation](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_CitationLocation.html)).
  `searchResultLocation` gives `searchResultIndex` ([SearchResultLocation](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_SearchResultLocation.html)).
  The answer is split into text segments. Our `startIndex`/`endIndex` spans must be computed from the segment lengths.
- **Models.** The announcement lists Claude Opus 4, Sonnet 4, Sonnet 3.7 and Sonnet 3.5 v2. `SearchResultBlock`
  lists Claude Opus 4.1, Opus 4, Sonnet 4.5, Sonnet 4, Sonnet 3.7 and 3.5 Haiku. Neither page lists **Claude Haiku 4.5**,
  the dev default (`DEFAULT_MODEL_PROFILE_ID="eu.anthropic.claude-haiku-4-5-20251001-v1:0"`, `scripts/deploy-dev.sh`).
  [VERIFY] whether Haiku 4.5 and newer Claude models support citations, and which `eu.` profiles do. The docs name no
  non-Claude model.
- **Limits.** A message takes up to 5 documents, each up to 4.5 MB. A message with a `document` must also have a `text` block.
  Documents go only in `user` messages ([Message restrictions](https://docs.aws.amazon.com/cli/v1/reference/bedrock-runtime/converse.html)).
  We send 12 Passages by default (`DEFAULT_NUMBER_OF_RESULTS`, `hybrid-retrieval.ts`). So we must use 1 document with
  `content` blocks, or 12 `searchResult` blocks. [VERIFY] a count limit on `searchResult` blocks.
- **Streaming.** `ConverseStream` sends `CitationsDelta` events
  ([CitationsDelta](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_CitationsDelta.html)).
  We do not stream, so this does not apply.
- **Guardrails.** `guardContent` is its own content block. Without it, the guardrail assesses the whole message
  ([ContentBlock](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_ContentBlock.html)). So our pattern,
  the question as the only `guardContent`, can stay next to `searchResult` blocks.
  [VERIFY] how the output guardrail masks PII inside a `citationsContent` block, and if masking moves the spans.
- **Contextual grounding.** In Converse it reads `guardContent` qualifiers `grounding_source` and `query`
  ([contextual grounding check](https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-contextual-grounding-check.html)).
  Our Grounding runs separately in `AnswerPolicy` through `ApplyGuardrail` (D-49). Native Citations do not replace it.
- **Tokens.** [VERIFY] whether Bedrock bills citation overhead as extra input tokens, and whether `sourceContent` counts as output tokens.

## Impact assessment
- **Answer quality.** Native Citations cannot name a Passage we did not send, so "unknown marker" refusals stop.
  Precision and recall of Citations are unknown: measure them. A missing citation block still refuses.
  The refusal rate can move in either direction.
- **Cost and tokens.** Today: about 12 x 512 = 6,100 Passage tokens per question (SEMANTIC chunks, ADR-0021), plus the
  prompt. Native Citations add an unknown citation prompt and may return `sourceContent` text. Estimate: +0 to +10 %
  input tokens, and more output tokens [VERIFY]. The spike measures `usage` per question.
- **Latency.** Unknown. More output tokens add time. The spike measures it against the 25 s Lambda timeout.
- **Model lock-in.** Native Citations are Claude only, and not every Claude model (see above). The model stays a context
  setting, but rule 2 would narrow it to "a Claude model with Citations". A non-Claude model then needs the marker
  path back: 2 paths, which D-203 rejected. We would also need a deploy-time check on `modelArn`.
- **Layering.** The change stays in `src/implementations/bedrock/`. `src/core` and `src/modules` stay AWS-free (rule 3).
  No `*.architecture.test.ts` should change. If one must change, it needs an ADR (rule 9).
- **Citation contract.** `contracts/query-response.contract.json` holds no citation fields. The response keeps
  `citations` and the `[n]` text that `addMarkers` (`answer-policy.ts`) writes. No contract change is expected.
- **Grounding.** `AnswerPolicy.finalise` stays the 1 answer gate (rule 5, D-49), with source, query and answer.
  The Evidence stays the cited Passages.
- **Frontend.** `citationLinker` (`frontend/packages/backstage-plugin-rag/src/chat/answer-view.ts`) reads the `[n]`
  markers in the answer text from the backend. They do not change, so the frontend should not change.
- **Evaluation.** `citation_hit` (`eval/scoring.py`) reads cited `sourceUri` values. It works for both approaches unchanged.

## What must change if we adopt it
- `src/implementations/bedrock/converse-generation.ts`: send `searchResult` blocks (or 1 document with `content`),
  read `citationsContent`, map each `searchResultIndex` to a Passage, build spans. Delete `parseCitationMarkers`
  and the `[n]` prompt rules in `SYSTEM_PROMPT` and `passagesPrompt`.
- `src/core/entities/entities.ts`: no change expected to `Citation`, `Evidence` or `Draft`.
- `src/modules/answering/answer-policy.ts`: no change expected.
- Tests: `converse-generation.test.ts` (delete the marker tests, add citation-block tests),
  `answer-generation-fake-contract.test.ts`, and the fake if its Draft shape changes.
- Infra: a check that `modelArn` names a model with Citations, next to `assertEuModelArn` (`infra/config.ts`). IAM: none
  expected; Converse already needs `bedrock:InvokeModel` [VERIFY].
- Docs: `docs/system/architecture.md` (Stage 7), `src/AGENTS.md`, root `AGENTS.md` rule 2, `GLOSSARY.md` if a term changes.
- Records: a decision-log entry, and a new ADR, because rule 2 narrows the model choice.
- Can be deleted: `parseCitationMarkers`, its tests (including the 2 D-209 tests), the `converse-unknown-marker` step.

## Evaluation method
A spike with no flag (greenfield: no compatibility flags). Use a branch or a script under `.scratch/`.
1. Pick 1 `eu.` Claude profile with Citations (for example Sonnet 4.5 [VERIFY]). Run both approaches on that model,
   so the model does not change the result.
2. Run the sample evaluation set (`eval/evaluation_set.json`, 28 cases) through both builds in dev.
   Use `eval/run_live_eval.mjs`, then `eval/score.py`. Each case uses 1 unit of the daily cap.
3. Record per approach: citation recall, refusal correctness, unknown-marker refusals, input and output tokens, and p50
   and p95 latency.
4. Only the owner or the chief of staff runs AWS calls, and only in dev.

Decision rule. Adopt only if all of these are true:
- citation recall is equal or better, and refusal correctness is equal or better;
- input plus output tokens rise by no more than 10 % per question;
- p95 latency rises by no more than 1 s;
- the owner accepts the Claude-only model limit.

Otherwise reject, and record why.

## Done when
- [ ] Each [VERIFY] above is closed or marked as open with a reason.
- [ ] The spike ran in dev on both approaches, and the numbers are in `## Comments`.
- [ ] The owner chose adopt or reject.
- [ ] A `docs/decision-log.md` entry records the choice and the numbers. If adopt, a follow-up build ticket exists.
- [ ] `docs/system/architecture.md`, "Why our code checks citations", points to that entry.

## Comments
- 2026-12-03: The dev default model, Claude Haiku 4.5, is not on any AWS Citations model list. Provisional view: reject,
  unless the spike shows a clear gain. The gain is small: native Citations remove only the marker parser, and
  Grounding stays. The cost is a Claude-only rule.
