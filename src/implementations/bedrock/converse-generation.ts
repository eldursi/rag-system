// ConverseGeneration: the 1 AnswerGeneration implementation (D-203). Steps:
//   1. retrieve top-k: the hybrid S3 Vectors retriever (the default) or the KB `Retrieve`;
//   2. optional Rerank (Bedrock Rerank API, eu-central-1: eu-west-1 has none), a step, not an interface;
//   3. Converse on the configured `modelArn`, with the passages numbered [1]..[k];
//   4. the Citation contract: every marker must name a numbered passage. An unknown marker, or no
//      valid marker at all, makes the Draft refusal-eligible (empty text). The Draft's Evidence is
//      the cited subset only, so the Answer policy receives only resolved Evidence.
// The retrieved-sources list lists EVERY retrieved result with its Retrieve score and `cited`, in Retrieve
// order: the per-question list the eval runner reads for retrieval recall@k.
//
// Conversations, only with `conversations` configured: a well-formed caller session id with stored
// turns continues; any other id starts a new session (`restarted`). With history, 1 extra Converse
// call rewrites the question into a standalone one for retrieval; the guardrail and the answer
// prompt get the original question, after the earlier answered turns as messages. Every turn is
// saved. An empty Draft (a guardrail block, no evidence) is saved with an empty answer, which is
// never sent to the model again. A Draft the Answer policy refuses later keeps its text (an
// accepted gap). A session fault (read, rewrite, save) lets the answer continue without it, never an error. All calls run
// inside the one cost-guard unit the Router took for this question.
import { RerankCommand, type RerankResult } from '@aws-sdk/client-bedrock-agent-runtime';
import { randomUUID } from 'node:crypto';
import { ConverseCommand, type ContentBlock, type ConverseCommandOutput, type Message } from '@aws-sdk/client-bedrock-runtime';
import { ok, err, type Result } from '../../core/result/result.js';
import type { Citation, Draft, Passage, Question, RetrievalInfo, Step } from '../../core/entities/entities.js';
import type { RetrievalError } from '../../core/errors/errors.js';
import type { AnswerGeneration } from '../../modules/interfaces/answer-generation.js';
import { CONVERSATION_WINDOW_TURNS, type ConversationStore, type RecordedTurn } from '../../modules/interfaces/conversation-store.js';
import { toRetrievalError } from './retrieval-error-map.js';
import { semanticRetriever, type KnowledgeBaseSettings, type Retriever } from './knowledge-base-retrieval.js';
import type { AwsSendClient } from '../aws-send-client.js';

export interface ConverseGenerationConfig extends KnowledgeBaseSettings {
  // An `eu.` inference profile from configuration (AGENTS.md rule 2).
  readonly modelArn: string;
  // Sent as inferenceConfig (temperature without topP). Unset = Bedrock defaults.
  readonly generationTemperature?: number;
  readonly generationMaxTokens?: number;
  // The retrieval step. Absent = the KB `Retrieve` (semantic); compose passes the hybrid
  // S3 Vectors retriever when RETRIEVAL_MODE=hybrid.
  readonly retriever?: Retriever;
  // The non-grounding input-output guardrail, applied in the Converse call to the question only
  // (guardContent) and to the answer. Grounding stays in the Answer policy.
  readonly inputOutputGuardrail?: { readonly guardrailId: string; readonly guardrailVersion: string };
  // The conversation turns. Absent = no session: each turn stands alone.
  readonly conversations?: ConversationStore;
  // The model that rewrites a follow-up into a standalone question. Absent = `modelArn`.
  readonly rewriteModelArn?: string;
}

// A session id this implementation continues: 2 to 100 characters of `[0-9a-zA-Z._:-]` (the Bedrock
// session id rule, kept for the ids it mints and accepts). Any other id starts a new session.
const SESSION_ID = /^[0-9a-zA-Z._:-]{2,100}$/;

// The text Converse returns in place of an answer when the input-output guardrail blocks the
// question: its `blockedInputMessaging` in infra/constructs/query-api-construct.ts. The fallback
// sign of an input block when the guardrail trace is missing.
// tests/architecture/guardrail-version.architecture.test.ts pins the 2 strings equal.
export const IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE = 'This request cannot be processed.';

// The refusal-eligible Draft: no text, no Evidence, and steps that name the reason.
function emptyDraft(steps: Step[], retrievedSources: Draft['retrievedSources'] = [], guardrailBlocked = false): Draft {
  return { text: '', evidence: { passages: [], citations: [], steps, ...(guardrailBlocked ? { guardrailBlocked } : {}) }, retrievedSources };
}

// The Rerank step: a client in eu-central-1 and the reranker model ARN from configuration.
export interface Reranker {
  readonly client: AwsSendClient;
  readonly modelArn: string;
}

const SYSTEM_PROMPT =
  'You answer questions about internal engineering documentation. Use only the numbered passages ' +
  'you are given. After each statement, cite the passage it comes from with its number in square ' +
  'brackets, one number per bracket, for example [1] or [2][3]. Do not cite a number that is not ' +
  'in the list. If the passages do not answer the question, say so and cite nothing.';

// The follow-up rewrite. Its output only drives retrieval, never the answer.
const REWRITE_SYSTEM_PROMPT =
  'You rewrite the last question of a conversation as one standalone question that a reader ' +
  'understands without the conversation. Keep its meaning and every name or identifier. ' +
  'Do not answer it. Reply with the question only.';
const REWRITE_MAX_TOKENS = 200;
// The stored window: the earlier turns a follow-up sees (the answered ones go to the rewrite and the answer prompt).
const HISTORY_TURNS = CONVERSATION_WINDOW_TURNS;

// One parsed Citation-marker answer: the text without markers and one span per valid marker.
export type ParsedMarkers =
  | { readonly kind: 'cited'; readonly text: string; readonly citations: readonly { startIndex: number; endIndex: number; marker: number }[] }
  | { readonly kind: 'unknown-marker'; readonly markers: readonly number[] }
  | { readonly kind: 'no-marker' };

// Whitespace before a marker goes with it, so "Friday. [1]" becomes "Friday.". Group 1 is code (a
// fenced block or an inline span): it stays text, so `rows[1]` in code is never a marker.
const MARKER = /(```[\s\S]*?```|`[^`\n]*`)|(\s*)\[(\d+)\]/g;
// A character that makes a glued bracketed number code-like, as in rows[0] or f()[9].
const GLUED = /[\w)`]/;

// The Citation contract. Markers are 1-based numbers of the k passages in the prompt. A marker's
// span is the answer text since the previous marker (adjacent markers share a span).
export function parseCitationMarkers(raw: string, k: number): ParsedMarkers {
  let text = '';
  let last = 0;
  let segmentStart = 0;
  const citations: { startIndex: number; endIndex: number; marker: number }[] = [];
  const unknown: number[] = [];
  for (const m of raw.matchAll(MARKER)) {
    if (m[1] !== undefined) continue;
    const marker = Number(m[3]);
    const outOfRange = marker < 1 || marker > k;
    // A glued number that names no passage is answer text (rows[0]), not an unknown marker.
    if (outOfRange && m[2] === '' && GLUED.test(raw[m.index - 1] ?? '')) continue;
    const before = raw.slice(last, m.index);
    if (before.length > 0) {
      segmentStart = text.length;
      text += before;
    }
    last = m.index + m[0].length;
    if (outOfRange) unknown.push(marker);
    else citations.push({ startIndex: segmentStart, endIndex: text.length, marker });
  }
  text += raw.slice(last);
  if (unknown.length > 0) return { kind: 'unknown-marker', markers: unknown };
  if (citations.length === 0) return { kind: 'no-marker' };
  return { kind: 'cited', text, citations };
}

export class ConverseGeneration implements AnswerGeneration {
  constructor(
    private readonly knowledgeBase: AwsSendClient, // bedrock-agent-runtime, eu-west-1: Retrieve
    private readonly model: AwsSendClient, // bedrock-runtime, eu-west-1: Converse
    private readonly config: ConverseGenerationConfig,
    private readonly reranker?: Reranker,
  ) {}

  async generate(question: Question): Promise<Result<Draft, RetrievalError>> {
    const store = this.config.conversations;
    if (!store) return this.answer(question, question.text, []);
    const events: Step[] = [];
    const { id, restarted, turns } = await this.openConversation(store, question.sessionId, events);
    // A refused or blocked turn (empty answer) keeps the session alive but is never fed back to the model.
    const history = turns.filter((t) => t.answer !== '');
    const searchText = history.length > 0 ? await this.rewrite(question.text, history, events) : question.text;
    const drafted = await this.answer(question, searchText, history);
    if (!drafted.ok) return drafted;
    let draft: Draft = { ...drafted.value, session: { id, restarted } };
    // Every Draft saves its turn, an empty one with `answer: ''`, so the next follow-up continues.
    // The store keeps 1 window per session: the last HISTORY_TURNS turns, written whole.
    const turn = { turnNumber: (turns.at(-1)?.turnNumber ?? 0) + 1, question: question.text, answer: draft.text, createdAt: new Date().toISOString() };
    const saved = await store.save(id, [...turns, turn].slice(-HISTORY_TURNS));
    if (!saved.ok) {
      events.push({ step: 0, type: 'session-save-failed' });
      draft = { ...draft, sessionSaveFailed: true };
    }
    return ok(withEvents(draft, events));
  }

  // A well-formed id with stored turns continues. Anything else is a new session, restarted when the
  // caller sent an id. A failed read is a new session too, with a step (the answer continues without it).
  private async openConversation(
    store: ConversationStore,
    asked: string | undefined,
    events: Step[],
  ): Promise<{ id: string; restarted: boolean; turns: readonly RecordedTurn[] }> {
    if (asked !== undefined && SESSION_ID.test(asked)) {
      const read = await store.recent(asked);
      if (read.ok && read.value.length > 0) return { id: asked, restarted: false, turns: read.value };
      if (!read.ok) events.push({ step: 0, type: 'session-read-failed' });
    }
    return { id: randomUUID(), restarted: asked !== undefined, turns: [] };
  }

  // 1 Converse call, temperature 0, no guardrail: the rewrite only shapes the search. A failed or
  // empty rewrite searches with the original question, with a step (the answer continues without it).
  private async rewrite(question: string, history: readonly RecordedTurn[], events: Step[]): Promise<string> {
    try {
      const out = (await this.model.send(
        new ConverseCommand({
          modelId: this.config.rewriteModelArn ?? this.config.modelArn,
          system: [{ text: REWRITE_SYSTEM_PROMPT }],
          messages: [{ role: 'user', content: [{ text: transcript(history, question) }] }],
          inferenceConfig: { temperature: 0, maxTokens: REWRITE_MAX_TOKENS },
        }),
      )) as ConverseCommandOutput;
      const text = replyText(out).trim();
      if (text !== '') return text;
    } catch {
      // Fall through: a rewrite fault is not an answer fault.
    }
    events.push({ step: 0, type: 'rewrite-failed' });
    return question;
  }

  // Retrieve (with `searchText`), optional Rerank, Converse. `question.text` stays the question the
  // guardrail and the answer prompt see; `history` goes before it as earlier messages.
  private async answer(question: Question, searchText: string, history: readonly RecordedTurn[]): Promise<Result<Draft, RetrievalError>> {
    const retriever = this.config.retriever ?? semanticRetriever(this.knowledgeBase, this.config);
    const retrieved = await retriever({ ...question, text: searchText });
    if (!retrieved.ok) return retrieved;
    const { passages } = retrieved.value;
    const retrieval: RetrievalInfo = { mode: retrieved.value.mode, ...(retrieved.value.fallback ? { fallback: true as const } : {}) };
    const withRetrieval = (draft: Result<Draft, RetrievalError>): Result<Draft, RetrievalError> =>
      draft.ok ? ok({ ...draft.value, retrieval }) : draft;
    // Nothing retrieved: nothing to cite, so no model call.
    if (passages.length === 0) return withRetrieval(ok(emptyDraft([{ step: 0, type: 'no-evidence' }], [])));

    try {
      // Prompt order: Retrieve order, or the reranker's order. Each entry keeps its Retrieve index.
      const order = this.reranker ? await this.rerank(searchText, passages) : passages.map((_, i) => i);
      if (order.length === 0) return err({ kind: 'retrieval/backend-unavailable', message: 'Rerank returned no results' });
      const guardrail = this.config.inputOutputGuardrail;
      const out = (await this.model.send(
        new ConverseCommand({
          modelId: this.config.modelArn,
          system: [{ text: SYSTEM_PROMPT }],
          messages: [...historyMessages(history), { role: 'user', content: userContent(question, order.map((i) => passages[i]!), guardrail !== undefined) }],
          ...this.inferenceConfig(),
          ...(guardrail
            ? { guardrailConfig: { guardrailIdentifier: guardrail.guardrailId, guardrailVersion: guardrail.guardrailVersion, trace: 'enabled' as const } }
            : {}),
        }),
      )) as ConverseCommandOutput;
      return withRetrieval(this.toDraft(out, passages, order));
    } catch (e) {
      return err(toRetrievalError(e));
    }
  }

  private inferenceConfig(): { inferenceConfig?: { temperature?: number; maxTokens?: number } } {
    const { generationTemperature, generationMaxTokens } = this.config;
    const settings = {
      ...(generationTemperature !== undefined ? { temperature: generationTemperature } : {}),
      ...(generationMaxTokens !== undefined ? { maxTokens: generationMaxTokens } : {}),
    };
    return Object.keys(settings).length > 0 ? { inferenceConfig: settings } : {};
  }

  // Bedrock Rerank over the retrieved texts; returns Retrieve indexes, most relevant first. A failed
  // or empty Rerank fails the query rather than answering on an unranked list.
  private async rerank(text: string, passages: readonly Passage[]): Promise<number[]> {
    const reranker = this.reranker!;
    const out = (await reranker.client.send(
      new RerankCommand({
        queries: [{ type: 'TEXT', textQuery: { text } }],
        sources: passages.map((p) => ({ type: 'INLINE', inlineDocumentSource: { type: 'TEXT', textDocument: { text: p.text } } })),
        rerankingConfiguration: {
          type: 'BEDROCK_RERANKING_MODEL',
          bedrockRerankingConfiguration: { modelConfiguration: { modelArn: reranker.modelArn }, numberOfResults: passages.length },
        },
      }),
    )) as { results?: RerankResult[] };
    return (out.results ?? []).map((r) => r.index).filter((i): i is number => i !== undefined && i >= 0 && i < passages.length);
  }

  private toDraft(out: ConverseCommandOutput, passages: readonly Passage[], order: readonly number[]): Result<Draft, RetrievalError> {
    const raw = replyText(out);
    // An input block becomes the empty Draft with `guardrailBlocked`.
    // The trace's input assessment
    // tells it apart from an output intervention; the blocked-input message is the fallback signal.
    // An output intervention (PII masked, or the blocked-output message) goes on, with a step:
    // a masked answer passes to grounding, a blocked one carries no marker and refuses.
    const intervened = out.stopReason === 'guardrail_intervened';
    if (intervened && (inputBlocked(out) || raw === IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE)) {
      return ok(emptyDraft([{ step: 0, type: 'guardrail-intervened/input', detail: 'BLOCKED' }], [], true));
    }
    const guard: Step[] = intervened ? [{ step: 0, type: 'guardrail-intervened/output', detail: 'INTERVENED' }] : [];
    if (raw.trim() === '') {
      // Evidence but no answer at all: a malformed response, a backend failure.
      return err({ kind: 'retrieval/backend-unavailable', message: 'Converse returned no answer text' });
    }
    const parsed = parseCitationMarkers(raw, order.length);
    if (parsed.kind === 'unknown-marker') {
      return ok(emptyDraft([...guard, { step: guard.length, type: 'converse-unknown-marker', detail: parsed.markers.join(',') }], listRetrieved(passages, new Set())));
    }
    if (parsed.kind === 'no-marker') return ok(emptyDraft([...guard, { step: guard.length, type: 'no-evidence' }], listRetrieved(passages, new Set())));

    // Evidence = the cited passages, in order of first citation; retrieved sources = every retrieved result.
    const cited: number[] = []; // Retrieve indexes
    const citations: Citation[] = parsed.citations.map(({ startIndex, endIndex, marker }) => {
      const retrieveIndex = order[marker - 1]!;
      if (!cited.includes(retrieveIndex)) cited.push(retrieveIndex);
      return { startIndex, endIndex, passageRef: cited.indexOf(retrieveIndex) };
    });
    return ok({
      text: parsed.text,
      evidence: { passages: cited.map((i) => passages[i]!), citations },
      retrievedSources: listRetrieved(passages, new Set(cited)),
    });
  }
}

function replyText(out: ConverseCommandOutput): string {
  return (out.output?.message?.content ?? []).map((block) => ('text' in block ? block.text ?? '' : '')).join('');
}

// The rewrite's 1 user message: the earlier turns, then the follow-up.
function transcript(history: readonly RecordedTurn[], question: string): string {
  const turns = history.map((t) => `User: ${t.question}\nAssistant: ${t.answer}`).join('\n\n');
  return `Conversation:\n\n${turns}\n\nLast question: ${question}`;
}

// The earlier turns as alternating user and assistant messages, oldest first. Plain text, not
// guard content: with a guardrail, only the new question is assessed.
function historyMessages(history: readonly RecordedTurn[]): Message[] {
  return history.flatMap((t): Message[] => [
    { role: 'user', content: [{ text: t.question }] },
    { role: 'assistant', content: [{ text: t.answer }] },
  ]);
}

// Session steps go first; every step is renumbered from 0.
function withEvents(draft: Draft, events: readonly Step[]): Draft {
  if (events.length === 0) return draft;
  const steps = [...events, ...(draft.evidence.steps ?? [])].map((e, step) => ({ ...e, step }));
  return { ...draft, evidence: { ...draft.evidence, steps } };
}

function passagesPrompt(numbered: readonly Passage[]): string {
  const list = numbered
    .map((p, i) => `[${i + 1}]${p.title ? ` ${p.title}` : ''}\n${p.text}`)
    .join('\n\n');
  return `Passages:\n\n${list}\n\nQuestion: `;
}

// With a guardrail, only the question is guard content: the passages are trusted corpus text, and an
// input filter on them (PII in a runbook) would block a fair question.
function userContent(question: Question, numbered: readonly Passage[], guarded: boolean): ContentBlock[] {
  if (!guarded) return [{ text: `${passagesPrompt(numbered)}${question.text}` }];
  return [{ text: passagesPrompt(numbered) }, { guardContent: { text: { text: question.text } } }];
}

// True when the guardrail trace shows a BLOCKED action on the input (any policy).
function inputBlocked(out: ConverseCommandOutput): boolean {
  const input = out.trace?.guardrail?.inputAssessment;
  return input !== undefined && /"action":"BLOCKED"/.test(JSON.stringify(input));
}

function listRetrieved(passages: readonly Passage[], cited: ReadonlySet<number>): Draft['retrievedSources'] {
  return passages.map((p, i) => ({ key: p.key ?? '', ...(p.score !== undefined ? { score: p.score } : {}), cited: cited.has(i) }));
}

