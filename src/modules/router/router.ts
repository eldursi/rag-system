// Router: the answer path. One run takes one query to one outcome (`QueryOutcome`); the serving
// module projects that outcome into the response and the audit record. Every question takes the
// same steps: freshness check -> cost guard -> exact lookup -> open the Conversation -> generate ->
// Answer policy -> record the turn, so grounding, refusal and the daily cap apply to all of them, and
// the Conversation stores only what the Answer policy let through.
import { err, type Result } from '../../core/result/result.js';
import type { Answer, Draft, ExactMatch, Question, RetrievedSource, Session, RetrievalInfo, Step } from '../../core/entities/entities.js';
import { errorMessage, type AppError } from '../../core/errors/errors.js';
import type { AnswerGeneration } from '../interfaces/answer-generation.js';
import type { ExactLookup } from '../interfaces/exact-lookup.js';
import type { CostGuard } from '../interfaces/cost-guard.js';
import type { FreshnessCheck, IndexStatus } from '../interfaces/freshness-check.js';
import type { AnswerPolicy } from '../answering/answer-policy.js';
import type { Conversation } from '../conversation/conversation.js';
import { detectIdentifiers } from './classifier.js';

// Interfaces only: the wiring file injects real or fake implementations, so the same logic runs in tests
// and in production.
export interface RouterDeps {
  readonly generation: AnswerGeneration;
  readonly exactLookup: ExactLookup;
  readonly costGuard: CostGuard;
  readonly freshnessCheck: FreshnessCheck;
  readonly answerPolicy: AnswerPolicy;
  // Follow-up conversations. Absent = no session: each turn stands alone.
  readonly conversation?: Conversation;
}

// A document the exact lookup found that the answer does not cite. A link only, never Evidence
// (D-98): grounding checks only what retrieval returned. A runtime field list, so
// `contracts/query-response.contract.json` can pin it.
export const RELATED_LINK_FIELDS = ['title', 'url'] as const;
export type RelatedLink = { readonly [K in (typeof RELATED_LINK_FIELDS)[number]]: string };

// The one outcome of a pipeline run. A new field is added here once and read by whichever
// projection (response or audit record) needs it.
export interface QueryOutcome {
  readonly result: Result<Answer, AppError>;
  // How many passages the answer path retrieved: the denominator of "context usage". Absent when
  // the run stopped before generation.
  readonly retrievedPassages?: number;
  // Exact-lookup hits the answer does not cite. Set only on an answer, and only when the lookup
  // did not fail.
  readonly related?: readonly RelatedLink[];
  // Why the exact lookup failed. The run still answers, without `related`. Audit record only.
  readonly lookupFault?: string;
  // Retrieved keys, scores where the path has them, cited flags. Set whenever generation ran.
  // Audit record only.
  readonly retrievedSources?: readonly RetrievedSource[];
  // The index age and completeness the freshness check read. Absent only when the gate read failed
  // or the run timed out or threw.
  readonly index?: IndexStatus;
  // The session this turn ended in, from the Conversation. The response returns its id; the audit
  // record keeps both fields.
  readonly session?: Session;
  readonly retrieval?: RetrievalInfo; // audit record only
  readonly sessionSaveFailed?: true; // audit record only
}

// Exact hits with a URL that the answer does not already cite, one link per URL. A hit without a
// URL is dropped: a link with nowhere to go is not useful.
function relatedLinks(matches: readonly ExactMatch[], answer: Answer): RelatedLink[] {
  const seen = new Set(answer.citations.map((c) => c.sourceUri));
  const links: RelatedLink[] = [];
  for (const { title, sourceUri: url } of matches) {
    if (!url || seen.has(url)) continue;
    seen.add(url);
    links.push({ title: title ?? url, url });
  }
  return links;
}

export class Router {
  constructor(private readonly deps: RouterDeps) {}

  // Never throws: a deadline timeout (`signal` aborted) and an unexpected rejection from below
  // (`serving/unexpected`) both come back as an outcome.
  async run(question: Question, signal?: AbortSignal): Promise<QueryOutcome> {
    try {
      const steps = this.steps(question, signal);
      return await (signal ? Promise.race([steps, rejectOnAbort(signal)]) : steps);
    } catch (reason) {
      // Return the typed timeout at once, without waiting for the transport to notice the abort,
      // so the reserved Lambda time remains for the audit write.
      const error: AppError = signal?.aborted
        ? { kind: 'retrieval/timeout', message: 'query request deadline exceeded' }
        : { kind: 'serving/unexpected', message: errorMessage(reason) };
      return { result: err(error) };
    }
  }

  private async steps(question: Question, signal?: AbortSignal): Promise<QueryOutcome> {
    // The pause check comes first, so a paused request starts no lookup and no paid work. A stale
    // index never blocks: it answers and reports itself in `index`.
    const freshness = await this.deps.freshnessCheck.authorizeAnswering();
    if (!freshness.ok) return { result: freshness };
    const { index } = freshness.value;
    if (freshness.value.decision === 'blocked') {
      return { index, result: err({ kind: 'content/paused', reason: freshness.value.reason }) };
    }
    // The cost guard runs before any lookup or model call (ADR-0007). Every run takes a new
    // allowance.
    const auth = await this.deps.costGuard.authorizeAnswer();
    if (!auth.ok) return { index, result: auth };
    if (auth.value.decision === 'blocked') {
      const kind = auth.value.cause === 'spend-stop' ? 'cost/spend-stop' : 'cost/over-cap';
      return { index, result: err({ kind, reason: auth.value.reason }) };
    }
    // A lookup fault lets the answer continue without it: `related` is decorative and the answer never depends on it, so a
    // malformed exact-index row or a table outage must not turn a charged question into a 502.
    let matches: readonly ExactMatch[] = [];
    let lookupFault: string | undefined;
    const identifiers = detectIdentifiers(question.text);
    if (identifiers.length > 0) {
      const looked = await this.deps.exactLookup.lookup(identifiers);
      if (looked.ok) matches = looked.value;
      else lookupFault = looked.error.message;
    }
    // A session fault never errors: a failed read is a new session with a step, a failed save a flag.
    const conversation = this.deps.conversation;
    const opened = conversation ? await conversation.open(question.sessionId) : undefined;
    const generated = await this.deps.generation.generate(question, opened?.history ?? []);
    if (!generated.ok) return { index, result: generated, ...(lookupFault ? { lookupFault } : {}) };
    const draft = withSessionSteps(generated.value, opened?.steps ?? []);
    const result = await this.deps.answerPolicy.finalise(question.text, draft.text, draft.evidence);
    // After the gate (D-49): a refused or failed turn is stored with an empty answer. A turn whose
    // deadline passed is not stored: the caller already got the timeout, never this answer.
    const saveFailed = conversation && opened && !signal?.aborted
      ? (await conversation.record(opened, question.text, result)).saveFailed
      : false;
    return {
      index,
      result,
      retrievedPassages: draft.evidence.passages.length,
      retrievedSources: draft.retrievedSources,
      ...(opened ? { session: { id: opened.id, restarted: opened.restarted } } : {}),
      ...(draft.retrieval ? { retrieval: draft.retrieval } : {}),
      ...(saveFailed ? { sessionSaveFailed: true as const } : {}),
      ...(lookupFault ? { lookupFault } : {}),
      ...(result.ok && !lookupFault ? { related: relatedLinks(matches, result.value) } : {}),
    };
  }
}

// Session steps go first; every step is renumbered from 0.
function withSessionSteps(draft: Draft, sessionSteps: readonly Step[]): Draft {
  if (sessionSteps.length === 0) return draft;
  const steps = [...sessionSteps, ...(draft.evidence.steps ?? [])].map((e, step) => ({ ...e, step }));
  return { ...draft, evidence: { ...draft.evidence, steps } };
}

function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise<never>((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}
