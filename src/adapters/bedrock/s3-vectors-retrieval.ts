// S3VectorsRetrieval: the rollback AnswerGenerationPort adapter (GENERATION_PATH=retrieve-and-generate).
// One `RetrieveAndGenerate` call on the S3 Vectors Knowledge Base: retrieve and generate in a single
// pass on `modelArn`. Retrieval settings and the result-to-Passage mapping come from
// knowledge-base-retrieval.ts, shared with the Converse path.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  RetrieveAndGenerateCommand,
  type RetrieveAndGenerateCommandOutput,
  type Citation as SdkCitation,
} from '@aws-sdk/client-bedrock-agent-runtime';
import { ok, err, type Result } from '../../core/result/result.js';
import type { Citation, Draft, Passage, Query, Session, TraceEvent } from '../../core/entities/entities.js';
import { errorMessage, errorName, type RetrievalError } from '../../core/errors/errors.js';
import type { AnswerGenerationPort } from '../../modules/ports/answer-generation-port.js';
import { toRetrievalError } from './retrieval-error-map.js';
import { toPassage, vectorSearchConfiguration, type KnowledgeBaseSettings } from './knowledge-base-retrieval.js';
import { BEDROCK_SESSION_ID, IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE, emptyDraft } from './generation-shared.js';
import type { AwsSendClient } from '../aws-send-client.js';

// The search settings come from KnowledgeBaseSettings, so RetrieveAndGenerate and Retrieve filter
// identically.
export interface S3VectorsRetrievalConfig extends KnowledgeBaseSettings {
  // An `eu.` inference profile from configuration (AGENTS.md rule 2).
  readonly modelArn: string;
  // The generation prompt; undefined = Bedrock's default prompt. A custom template needs both
  // $search_results$ and $output_format_instructions$.
  readonly generationPromptTemplate?: string;
  // Native query decomposition: a compound question becomes sub-queries whose results are pooled,
  // still in one call and one cost-cap unit. Off by default (QUERY_DECOMPOSITION=on): it adds
  // latency and is not measured as a win yet.
  readonly queryDecomposition?: boolean;
  // Sent as textInferenceConfig (temperature without topP). Unset = Bedrock defaults.
  readonly generationTemperature?: number;
  readonly generationMaxTokens?: number;
  // The non-grounding guardrail applied in-call to the question (prompt attack, content filters) and
  // the answer (PII masking). Grounding runs once per answer, in the Answer policy.
  readonly inputOutputGuardrail?: { readonly guardrailId: string; readonly guardrailVersion: string };
}

// The generation prompt is the file generation-prompt.txt in the Lambda package root, read once at
// cold start. Both placeholders are required: without $output_format_instructions$
// RetrieveAndGenerate returns empty citations and every answer refuses.
export function resolveGenerationPromptTemplate(raw: string): string {
  if (!raw.includes('$search_results$')) {
    throw new Error('The generation prompt must contain the $search_results$ placeholder (Bedrock requirement)');
  }
  if (!raw.includes('$output_format_instructions$')) {
    throw new Error('The generation prompt must contain the $output_format_instructions$ placeholder (AWS requires it for Citations)');
  }
  return raw;
}

export const GENERATION_PROMPT_FILE = 'generation-prompt.txt';

// A missing file or a missing placeholder throws, so a bad package fails the cold start, not every query.
export function loadBundledGenerationPrompt(dir: string): string {
  return resolveGenerationPromptTemplate(readFileSync(join(dir, GENERATION_PROMPT_FILE), 'utf8').trim());
}

export class S3VectorsRetrieval implements AnswerGenerationPort {
  constructor(
    private readonly client: AwsSendClient,
    private readonly config: S3VectorsRetrievalConfig,
  ) {}

  // The prompt, the inference settings and the input-output guardrail; undefined when nothing is
  // set (Bedrock defaults apply). No in-call grounding: it runs once per answer, in AnswerPolicy.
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

  // Conversations: a well-formed caller session id is sent as `sessionId`, so Bedrock continues
  // that conversation. A malformed id is never sent. When Bedrock refuses a sent id with an error
  // that names the session (expired or unknown, `isSessionRefusal`), the question is asked once more
  // without it and starts a new session. The retry stays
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
      // A response the mapping cannot read is a backend failure.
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

  // Maps the response to a Draft. 2 refusal-eligible cases return an empty Draft rather than an
  // error, so AnswerPolicy refuses as usual. The trace names the reason, for the audit record only:
  //  1. `guardrail-intervened/input`: the input-output guardrail blocked the question
  //     (guardrailAction INTERVENED and the blocked-input message as text). It sets
  //     `guardrailBlocked`. Nothing blocks an answer; PII is masked.
  //  2. `no-evidence`: the answer cites no retrieved reference, so it must refuse rather than ship
  //     unsupported. When the guardrail also masked that answer, `guardrail-intervened/output` comes
  //     first. An intervened answer with references is a masked answer: it goes on to grounding.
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
      return ok(withSession(emptyDraft([{ step: 0, type: 'guardrail-intervened/input', detail: String(out.guardrailAction) }], [], true)));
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
      // An answer with no supporting reference cannot be cited (case 2).
      return ok(withSession(emptyDraft([...outputIntervention, { step: outputIntervention.length, type: 'no-evidence' }])));
    }
    return ok(withSession({
      text,
      evidence: { passages, citations },
      retrievalTrace: passages.map((p) => ({ key: p.key ?? '', cited: true })),
    }));
  }
}

// The retry is a second paid call, so only a refusal that names the session counts. AWS documents
// no session error, so the message is the only signal.
// [VERIFY]: Bedrock's message for an expired or unknown `sessionId` contains the word "session"
// (any case), as a ValidationException or a ResourceNotFoundException. If it does not, a stale id
// fails as `retrieval/invalid-query` (a 502), and this pattern must change.
const SESSION_REFERENCE = /session/i;

// True when Bedrock refused the sent session id. Every other ValidationException (query shaping,
// configuration, the Legacy-model refusal) and a wrong knowledge base id return their error at
// at once.
function isSessionRefusal(e: unknown): boolean {
  const name = errorName(e);
  return (name === 'ValidationException' || name === 'ResourceNotFoundException') && SESSION_REFERENCE.test(errorMessage(e));
}

// The error message becomes the audit record's `errorDetail`. A raw session id there would let an
// audit reader continue the conversation, so a quoted sent id is replaced.
function withoutSessionId(error: RetrievalError, sentId: string | undefined): RetrievalError {
  return sentId === undefined ? error : { ...error, message: error.message.split(sentId).join('[session id]') };
}

