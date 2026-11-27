// Router: the Query pipeline. One run takes one query to one outcome (`QueryOutcome`); the serving
// module projects that outcome into the response and the audit record. Every question takes the
// same steps: freshness gate -> cost guard -> exact lookup -> generate -> Answer policy, so
// grounding, refusal and the daily cap apply to all of them.
import { err, type Result } from '../../core/result/result.js';
import type { Answer, ExactMatch, Query, QueryClassification, RetrievalTraceEntry, Session, Tier, RetrievalInfo } from '../../core/entities/entities.js';
import { errorMessage, type AppError } from '../../core/errors/errors.js';
import type { AnswerGenerationPort } from '../ports/answer-generation-port.js';
import type { ExactLookupPort } from '../ports/exact-lookup-port.js';
import type { CostGuardPort } from '../ports/cost-guard-port.js';
import type { FreshnessGatePort, IndexStatus } from '../ports/freshness-gate-port.js';
import type { AnswerPolicy } from '../answering/answer-policy.js';
import { classify } from './classifier.js';

// Ports only: the composition root injects real or fake adapters, so the same logic runs in tests
// and in production.
export interface RouterDeps {
  readonly generation: AnswerGenerationPort;
  readonly exactLookup: ExactLookupPort;
  readonly costGuard: CostGuardPort;
  readonly freshnessGate: FreshnessGatePort;
  readonly answerPolicy: AnswerPolicy;
}

// A document the exact lookup found that the answer does not cite. A link only, never Evidence:
// RetrieveAndGenerate cannot take caller-supplied passages. A runtime field list, so
// `contracts/query-response.contract.json` can pin it.
export const RELATED_LINK_FIELDS = ['title', 'url'] as const;
export type RelatedLink = { readonly [K in (typeof RELATED_LINK_FIELDS)[number]]: string };

// The one outcome of a pipeline run. A new field is added here once and read by whichever
// projection (response or audit record) needs it.
export interface QueryOutcome {
  readonly tier: Tier;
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
  readonly retrievalTrace?: readonly RetrievalTraceEntry[];
  // The index age and completeness the freshness gate read. Absent only when the gate read failed
  // or the run timed out or threw.
  readonly index?: IndexStatus;
  // The session this turn ended in, from the Draft. The response returns its id; the audit record
  // keeps both fields.
  readonly session?: Session;
  readonly retrieval?: RetrievalInfo; // audit record only
  readonly sessionSaveFailed?: true; // audit record only
}

// Exact hits with a URL that the answer does not already cite, one link per URL. A hit without a
// URL is dropped: a link with nowhere to go is not useful.
function relatedLinks(matches: readonly ExactMatch[], answer: Answer): RelatedLink[] {
  const seen = new Set(answer.citations.map((c) => c.sourceUri));
  const links: RelatedLink[] = [];
  for (const { passage } of matches) {
    const url = passage.sourceUri;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    links.push({ title: passage.title ?? url, url });
  }
  return links;
}

export class Router {
  constructor(private readonly deps: RouterDeps) {}

  // Never throws: a deadline timeout (`signal` aborted) and an unexpected rejection from below
  // (`serving/unexpected`) both come back as an outcome.
  async run(query: Query, signal?: AbortSignal): Promise<QueryOutcome> {
    const classification = classify(query);
    try {
      const steps = this.steps(query, classification);
      return await (signal ? Promise.race([steps, rejectOnAbort(signal)]) : steps);
    } catch (reason) {
      // Return the typed timeout at once, without waiting for the transport to notice the abort,
      // so the reserved Lambda time remains for the audit write.
      const error: AppError = signal?.aborted
        ? { kind: 'retrieval/timeout', message: 'query request deadline exceeded' }
        : { kind: 'serving/unexpected', message: errorMessage(reason) };
      return { tier: classification.tier, result: err(error) };
    }
  }

  private async steps(query: Query, { tier, identifiers }: QueryClassification): Promise<QueryOutcome> {
    // The pause check comes first, so a paused request starts no lookup and no paid work. A stale
    // index never blocks: it answers and reports itself in `index`.
    const freshness = await this.deps.freshnessGate.authorizeAnswering();
    if (!freshness.ok) return { tier, result: freshness };
    const { index } = freshness.value;
    if (freshness.value.decision === 'blocked') {
      return { tier, index, result: err({ kind: 'freshness/paused', reason: freshness.value.reason }) };
    }
    // The cost guard runs before any lookup or model call (ADR-0007). Every run takes a new
    // allowance, even when the caller repeats its request key.
    const auth = await this.deps.costGuard.authorizeAnswer();
    if (!auth.ok) return { tier, index, result: auth };
    if (auth.value.decision === 'blocked') {
      const kind = auth.value.cause === 'kill-switch' ? 'cost/kill-switch' : 'cost/over-cap';
      return { tier, index, result: err({ kind, reason: auth.value.reason }) };
    }
    // A lookup fault fails soft: `related` is decorative and the answer never depends on it, so a
    // malformed exact-index row or a table outage must not turn a charged question into a 502.
    let matches: readonly ExactMatch[] = [];
    let lookupFault: string | undefined;
    if (identifiers.length > 0) {
      const looked = await this.deps.exactLookup.lookup(identifiers);
      if (looked.ok) matches = looked.value;
      else lookupFault = looked.error.message;
    }
    const draft = await this.deps.generation.generate(query);
    if (!draft.ok) return { tier, index, result: draft, ...(lookupFault ? { lookupFault } : {}) };
    const result = await this.deps.answerPolicy.finalise(query.text, draft.value.text, draft.value.evidence);
    return {
      tier,
      index,
      result,
      retrievedPassages: draft.value.evidence.passages.length,
      retrievalTrace: draft.value.retrievalTrace,
      ...(draft.value.session ? { session: draft.value.session } : {}),
      ...(draft.value.retrieval ? { retrieval: draft.value.retrieval } : {}),
      ...(draft.value.sessionSaveFailed ? { sessionSaveFailed: true as const } : {}),
      ...(lookupFault ? { lookupFault } : {}),
      ...(result.ok && !lookupFault ? { related: relatedLinks(matches, result.value) } : {}),
    };
  }
}

function rejectOnAbort(signal: AbortSignal): Promise<never> {
  return new Promise<never>((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}
