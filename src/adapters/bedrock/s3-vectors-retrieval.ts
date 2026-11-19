// S3VectorsRetrieval: the ADR-0017 production AnswerGenerationPort adapter over the classic VECTOR
// Knowledge Base stored on S3 Vectors: one metered `RetrieveAndGenerate` call (single-pass
// retrieve + generate on `modelArn`, which is configuration (D-45); the call the Router cost-guards). There is no multi-hop loop on this
// engine - ADR-0017 accepted risk 3. Retrieval settings and the result-to-Passage mapping come
// from the shared Knowledge Base retrieval module (ticket 47, D-68).
//
// AGENTS.md rules: 1 (eu-west-1 client via client.ts), 3 (AWS types confined here), 4 (no throwing -
// every failure is a RetrievalError in a Result, via the shared retrieval-error-map).
//
// [VERIFY at a dev deploy]: the numberOfResults accepted range and the live citation metadata key
// names (location-first extraction keeps us safe if keys differ).
import {
  RetrieveAndGenerateCommand,
  type RetrieveAndGenerateCommandOutput,
  type Citation as SdkCitation,
} from '@aws-sdk/client-bedrock-agent-runtime';
import { ok, err, type Result } from '../../core/result/result.js';
import type { Citation, Draft, Passage, Query, Session, TraceEvent } from '../../core/entities/entities.js';
import { errorMessage, type RetrievalError } from '../../core/errors/errors.js';
import type { AnswerGenerationPort } from '../../modules/ports/answer-generation-port.js';
import { toRetrievalError } from './retrieval-error-map.js';
import { toPassage, vectorSearchConfiguration, type KnowledgeBaseSettings } from './knowledge-base-retrieval.js';
import type { AwsSendClient } from '../aws-send-client.js';


// knowledgeBaseId, numberOfResults ("top-k", default 12) and suppressDeprecated (slice 5, default
// ON) come from KnowledgeBaseSettings, so RetrieveAndGenerate and Retrieve filter identically.
export interface S3VectorsRetrievalConfig extends KnowledgeBaseSettings {
  // The generation model for RetrieveAndGenerate: an `eu.` inference profile from configuration,
  // passed in via env (AGENTS.md rule 2, D-45). Never a model ID written in code.
  readonly modelArn: string;
  // Generation prompt for RetrieveAndGenerate (slice 6: "chunk metadata in the model's context").
  // Steers grounded, attributed answers that prefer recent sources. undefined => Bedrock's default
  // prompt. A custom template needs both $search_results$ and $output_format_instructions$ (D-58).
  // [VERIFY]: whether $search_results$ exposes chunk metadata (title/date) to the model.
  readonly generationPromptTemplate?: string;
  // Query decomposition (docs/14_rag_quality_roadmap.md R2): break a compound question into sub-queries, retrieve per
  // sub-query, then pool - one of the few accuracy levers we have with no reranker + semantic-only
  // retrieval. It is native `orchestrationConfiguration.queryTransformationConfiguration`, so it's
  // ONE `/query` call (no extra cost-cap unit; only per-call latency + underlying retrieves).
  // Default OFF (env `QUERY_DECOMPOSITION=on`) - it helps compound questions but adds latency and
  // isn't always a win, so the capability ships without changing behaviour until enabled + measured (R5).
  readonly queryDecomposition?: boolean;
  // D-57: sent as textInferenceConfig (temperature without topP). Unset -> Bedrock defaults.
  readonly generationTemperature?: number;
  readonly generationMaxTokens?: number;
  // Ticket 15 (D-99): the NON-grounding guardrail RetrieveAndGenerate applies in-call to the question
  // (prompt attack, content filters) and the answer (PII masking). Grounding is not here: it runs once
  // per answer in the Answer policy (D-49).
  readonly inputOutputGuardrail?: { readonly guardrailId: string; readonly guardrailVersion: string };
}

// GENERATION_PROMPT_TEMPLATE env resolution (slice 6). LIVE FINDING (2026-07-28, first
// RagRetrievalStack deploy): a CUSTOM promptTemplate makes RetrieveAndGenerate return citations with
// EMPTY retrievedReferences (Bedrock's built-in prompt returns them populated). The app requires a
// citable reference per answer (C1), so a custom template makes EVERY grounded query refuse. So the
// DEFAULT is Bedrock's own prompt (undefined) - citations intact; recency/attribution come from
// Bedrock's built-in RAG prompt + the slice-6 chunk metadata surfaced in passages. A custom template
// must contain both placeholders (D-58). The 2026-07-28 template had only $search_results$ and
// $query$ (git 8d8fc48), so the likely cause of the empty references is the missing
// $output_format_instructions$, not custom templates in general [VERIFY in dev]. The dev deploy now
// sends infra/prompts/generation-prompt.txt (D-129); production stays on Bedrock's default until the
// dev citation check in docs/RUNBOOK.md passes.
//  - unset / blank / 'off' -> undefined (Bedrock default prompt)
//  - custom -> used as-is if it has $search_results$ and $output_format_instructions$, else THROW at cold start (fail fast)
export function resolveGenerationPromptTemplate(raw: string | undefined): string | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  if (raw.trim().toLowerCase() === 'off') return undefined;
  if (!raw.includes('$search_results$')) {
    throw new Error("GENERATION_PROMPT_TEMPLATE must contain the $search_results$ placeholder (Bedrock requirement), or be 'off'");
  }
  if (!raw.includes('$output_format_instructions$')) {
    throw new Error("GENERATION_PROMPT_TEMPLATE must contain the $output_format_instructions$ placeholder (AWS requires it for Citations), or be 'off'");
  }
  return raw;
}

// The text RetrieveAndGenerate returns in place of an answer when the input-output guardrail blocks
// the question: its `blockedInputMessaging` in infra/constructs/query-api-construct.ts. RetrieveAndGenerate
// returns no guardrail assessment, so this text is the only field that tells an input block from an
// output intervention (D-108). tests/fitness/guardrail-version.fitness.test.ts pins the 2 strings equal.
export const IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE = 'This request cannot be processed.';

export class S3VectorsRetrieval implements AnswerGenerationPort {
  constructor(
    private readonly client: AwsSendClient, // narrow surface: trivially mockable, no live calls in tests
    private readonly config: S3VectorsRetrievalConfig,
  ) {}

  // RetrieveAndGenerate generationConfiguration: the slice-6 generation prompt and the D-57
  // textInferenceConfig (temperature without topP, max tokens), and the ticket-15 input-output
  // guardrail. undefined when nothing is set (Bedrock defaults apply). No in-call GROUNDING (D-49):
  // contextual grounding runs once per answer, in AnswerPolicy's ApplyGuardrail check.
  private generationConfiguration():
    | {
        promptTemplate?: { textPromptTemplate: string };
        inferenceConfig?: { textInferenceConfig: { temperature?: number; maxTokens?: number } };
        guardrailConfiguration?: { guardrailId: string; guardrailVersion: string };
      }
    | undefined {
    const { generationPromptTemplate, generationTemperature, generationMaxTokens, inputOutputGuardrail } = this.config;
    const text = {
      ...(generationTemperature !== undefined ? { temperature: generationTemperature } : {}),
      ...(generationMaxTokens !== undefined ? { maxTokens: generationMaxTokens } : {}),
    };
    const hasText = Object.keys(text).length > 0;
    if (!generationPromptTemplate && !hasText && !inputOutputGuardrail) return undefined;
    return {
      ...(generationPromptTemplate ? { promptTemplate: { textPromptTemplate: generationPromptTemplate } } : {}),
      ...(hasText ? { inferenceConfig: { textInferenceConfig: text } } : {}),
      ...(inputOutputGuardrail
        ? { guardrailConfiguration: { guardrailId: inputOutputGuardrail.guardrailId, guardrailVersion: inputOutputGuardrail.guardrailVersion } }
        : {}),
    };
  }

  // RetrieveAndGenerate - retrieval + generation in one metered call. The Router cost-guards
  // this call (ADR-0007).
  //
  // Conversations (ticket 70, D-120): a well-formed caller session id is sent as `sessionId`, so
  // Bedrock continues that conversation. A malformed id is never sent. When Bedrock refuses a sent
  // id with an error that names the session (an expired or unknown session, `isSessionRefusal`,
  // D-122), the question is asked once more without it and starts a new session. The retry stays
  // inside the one cost-guard unit the Router took for this question. Any other error returns as is.
  async generate(query: Query): Promise<Result<Draft, RetrievalError>> {
    const { sessionId } = query;
    const continuable = sessionId !== undefined && BEDROCK_SESSION_ID.test(sessionId) ? sessionId : undefined;
    try {
      const first = await this.send(query.text, continuable);
      if (first.ok) return this.toDraft(first.value, sessionId);
      if (continuable !== undefined && isSessionRefusal(first.error)) {
        const fresh = await this.send(query.text, undefined);
        return fresh.ok ? this.toDraft(fresh.value, sessionId) : err(toRetrievalError(fresh.error));
      }
      return err(withoutSessionId(toRetrievalError(first.error), continuable));
    } catch (e) {
      // A response the mapping cannot read is a backend failure, as it was before sessions.
      return err(toRetrievalError(e));
    }
  }

  // One RetrieveAndGenerate call. The thrown SDK error is kept as it is, so `generate` can tell a
  // refused session from any other failure before it maps the error.
  private async send(text: string, sessionId: string | undefined): Promise<Result<RetrieveAndGenerateCommandOutput, unknown>> {
    try {
      const generationConfiguration = this.generationConfiguration();
      const out = (await this.client.send(
        new RetrieveAndGenerateCommand({
          input: { text },
          ...(sessionId !== undefined ? { sessionId } : {}),
          retrieveAndGenerateConfiguration: {
            type: 'KNOWLEDGE_BASE',
            knowledgeBaseConfiguration: {
              knowledgeBaseId: this.config.knowledgeBaseId,
              modelArn: this.config.modelArn,
              retrievalConfiguration: {
                vectorSearchConfiguration: vectorSearchConfiguration(this.config),
              },
              ...(generationConfiguration ? { generationConfiguration } : {}),
              // R2: native query decomposition (compound question -> sub-queries -> pooled retrieve),
              // when enabled. Off by default so behaviour is unchanged until measured (R5).
              ...(this.config.queryDecomposition
                ? { orchestrationConfiguration: { queryTransformationConfiguration: { type: 'QUERY_DECOMPOSITION' } } }
                : {}),
            },
          },
        }),
      )) as RetrieveAndGenerateCommandOutput;
      return ok(out);
    } catch (e) {
      return err(e);
    }
  }

  // Maps the R&G response to a Draft. Two deliberate refusal-eligible cases (D-37) return
  // an EMPTY Draft rather than an error, so AnswerPolicy issues its standard graceful refusal. The
  // trace names the reason; the Answer policy carries it into the audit record only (D-108):
  //  1. `guardrail-intervened/input`: the in-call input-output guardrail (ticket 15, D-99) blocked
  //     the question. guardrailAction is INTERVENED and the text is the guardrail's blocked-input
  //     message. R&G returns no guardrail assessment, so that message is the only evidence;
  //  2. `no-evidence`: the answer cites ZERO retrieved references ("I don't know"-style output), so
  //     it must refuse rather than ship an unsupported answer (C1/R1). When the guardrail also
  //     changed that answer (PII masked), `guardrail-intervened/output` comes first. An INTERVENED
  //     answer WITH references is a masked answer: it passes through to grounding.
  // The retrieval trace lists the cited references only, without scores: that is all
  // RetrieveAndGenerate returns.
  // `askedSession` is the id the caller sent, if any. Every Draft, the empty ones included, carries
  // the session Bedrock returned, so a refused turn does not end the conversation. The turn counts
  // as restarted when the caller sent an id and Bedrock answered in a different session.
  private toDraft(out: RetrieveAndGenerateCommandOutput, askedSession: string | undefined): Result<Draft, RetrievalError> {
    const session: Session | undefined = out.sessionId
      ? { id: out.sessionId, restarted: askedSession !== undefined && askedSession !== out.sessionId }
      : undefined;
    const withSession = (draft: Draft): Draft => (session ? { ...draft, session } : draft);
    const intervened = out.guardrailAction !== undefined && out.guardrailAction !== 'NONE';
    if (intervened && out.output?.text === IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE) {
      return ok(withSession(emptyDraft([{ step: 0, type: 'guardrail-intervened/input', detail: String(out.guardrailAction) }])));
    }
    const outputIntervention: TraceEvent[] = intervened
      ? [{ step: 0, type: 'guardrail-intervened/output', detail: String(out.guardrailAction) }]
      : [];
    const passages: Passage[] = [];
    const citations: Citation[] = [];
    for (const c of (out.citations ?? []) as SdkCitation[]) {
      const span = c.generatedResponsePart?.textResponsePart?.span;
      for (const ref of c.retrievedReferences ?? []) {
        citations.push({ startIndex: span?.start ?? 0, endIndex: span?.end ?? 0, passageRef: passages.length });
        passages.push(toPassage(ref));
      }
    }
    const text = out.output?.text ?? '';
    if (!text && passages.length === 0) {
      // Neither answer nor evidence: malformed response, not a refusal case.
      return err({ kind: 'retrieval/backend-unavailable', message: 'RetrieveAndGenerate returned no output and no citations' });
    }
    if (passages.length === 0) {
      // Answer with no supporting references is uncitable - refusal-eligible empty Draft (case 2).
      return ok(withSession(emptyDraft([...outputIntervention, { step: outputIntervention.length, type: 'no-evidence' }])));
    }
    return ok(withSession({
      text,
      evidence: { passages, citations },
      retrievalTrace: passages.map((p) => ({ key: p.key ?? '', cited: true })),
    }));
  }
}

// Bedrock's own rule for a `sessionId`: 2 to 100 characters of `[0-9a-zA-Z._:-]` (RetrieveAndGenerate
// API reference). An id outside it would only come back as a ValidationException, so it is not sent.
const BEDROCK_SESSION_ID = /^[0-9a-zA-Z._:-]{2,100}$/;

// D-122 (Codex review M1): the retry is a second paid call, so only a refusal that names the
// session counts. AWS documents no session error, so the message is the only signal.
// [VERIFY at deploy 11]: Bedrock's message for an expired or unknown `sessionId` contains the word
// "session" (any case), and it comes as a ValidationException or a ResourceNotFoundException.
// If it does not, a stale id fails as `retrieval/invalid-query` (a 502), and this pattern changes.
const SESSION_REFERENCE = /session/i;

// True when Bedrock refused the sent session id. Every other ValidationException (query shaping,
// configuration, the Legacy-model refusal) and a wrong knowledge base id return their error at
// once, as they did before sessions.
function isSessionRefusal(e: unknown): boolean {
  const name = (e as { name?: string } | null)?.name;
  return (name === 'ValidationException' || name === 'ResourceNotFoundException') && SESSION_REFERENCE.test(errorMessage(e));
}

// The error message becomes the audit record's `errorDetail`. A raw session id there would let an
// audit reader continue the conversation (D-122), so a quoted sent id is replaced.
function withoutSessionId(error: RetrievalError, sentId: string | undefined): RetrievalError {
  return sentId === undefined ? error : { ...error, message: error.message.split(sentId).join('[session id]') };
}

function emptyDraft(trace: TraceEvent[]): Draft {
  return { text: '', evidence: { passages: [], citations: [], trace }, retrievalTrace: [] };
}
