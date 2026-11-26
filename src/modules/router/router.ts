// Router module: the Query pipeline. One run takes one query to one outcome (`QueryOutcome`,
// D-69); the serving module projects that outcome into the response and the audit record. Every
// question takes one answer lane (D-53): freshness gate -> cost guard -> exact lookup -> generate
// -> Answer policy, so grounding/refusal and the daily cap apply to all of them.
import { err, type Result } from '../../core/result/result.js';
import type { Answer, ExactMatch, Query, QueryClassification, RetrievalTraceEntry, Session, Tier, RetrievalInfo } from '../../core/entities/entities.js';
import { errorMessage, type AppError } from '../../core/errors/errors.js';
import type { AnswerGenerationPort } from '../ports/answer-generation-port.js';
import type { ExactLookupPort } from '../ports/exact-lookup-port.js';
import type { CostGuardPort } from '../ports/cost-guard-port.js';
import type { FreshnessGatePort, IndexStatus } from '../ports/freshness-gate-port.js';
import type { AnswerPolicy } from '../answering/answer-policy.js';
import { classify } from './classifier.js';

// The Router orchestrates PORTS ONLY - it never calls AWS directly (docs/01 §6 rule). It is
// injected with adapters (real or fake), so the same logic runs in tests and in production.
export interface RouterDeps {
  readonly generation: AnswerGenerationPort;
  readonly exactLookup: ExactLookupPort;
  readonly costGuard: CostGuardPort;
  readonly freshnessGate: FreshnessGatePort;
  readonly answerPolicy: AnswerPolicy;
}

// A document the exact lookup found that the answer does not cite. A link only, never Evidence:
// RetrieveAndGenerate generates from Knowledge Base retrieval alone and cannot take caller-supplied
// passages (D-53). A runtime field list, so `contracts/query-response.contract.json` can pin it.
export const RELATED_LINK_FIELDS = ['title', 'url'] as const;
export type RelatedLink = { readonly [K in (typeof RELATED_LINK_FIELDS)[number]]: string };

// The one outcome of a Query pipeline run (D-69). The serving module projects it twice: into the
// HTTP response and into the audit record. A new field (the freshness `index`, the retrieval
// trace) is added here once and read by whichever projection needs it.
export interface QueryOutcome {
  readonly tier: Tier;
  readonly result: Result<Answer, AppError>;
  // How many passages the answered path actually retrieved (the denominator for the serving
  // layer's "context usage" figure - what share of retrieved context the answer cited). Set only
  // when an answer path ran (a finalise call); absent on earlier errors (cost block, freshness
  // pause) where no context was fetched. Metadata only - never changes routing.
  readonly retrievedPassages?: number;
  // Exact-lookup hits the answer does not cite. Set only when the Answer policy returned an answer
  // and the exact lookup did not fail.
  readonly related?: readonly RelatedLink[];
  // D-98: why the exact lookup failed (a malformed exact-index row or a backend outage), when it
  // did. The run still answers, without `related`. Audit projection only, never the response.
  readonly lookupFault?: string;
  // The Draft's retrieval trace (D-68, D-76): retrieved keys, scores where the generation path has
  // them, cited flags. Set whenever generation ran. Audit projection only, never the response.
  readonly retrievalTrace?: readonly RetrievalTraceEntry[];
  // The index age and completeness the freshness gate read (D-75). Set on every outcome after a
  // successful gate read, the operator pause included; absent only when the gate read failed or
  // the run timed out or threw.
  readonly index?: IndexStatus;
  // The conversation session this turn ended in (ticket 70, D-120), from the Draft. Set whenever
  // generation ran on an engine that keeps sessions, a refusal included; absent on an earlier error
  // and on a Converse path without a conversation store (D-180). The response returns its id; the audit record keeps both fields.
  readonly session?: Session;
  // D-180: the retriever the Converse path ran, from the Draft. Audit projection only.
  readonly retrieval?: RetrievalInfo;
  // D-180: the Converse path answered but did not save the turn, from the Draft. Audit projection only.
  readonly sessionSaveFailed?: true;
}

// Exact hits with a URL that the answer does not already cite, one link per URL. A hit without a
// URL is dropped: a link with nowhere to go is not useful to the reader.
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
  // Keeps all concrete adapters injected at the composition root, preserving no-AWS-in-core
  // and making the same routing code executable against fakes in tests.
  constructor(private readonly deps: RouterDeps) {}

  // Runs one query through the pipeline and returns its one outcome. It never throws: the
  // query is classified once, here, so every outcome carries the tier, including a deadline
  // timeout (`signal` aborted) and an unexpected rejection from below (`serving/unexpected`).
  async run(query: Query, signal?: AbortSignal): Promise<QueryOutcome> {
    const classification = classify(query);
    try {
      const steps = this.steps(query, classification);
      return await (signal ? Promise.race([steps, rejectOnAbort(signal)]) : steps);
    } catch (reason) {
      // The cancellation signal reaches every production AWS SDK call through the composition-root
      // client wrappers. Do not wait for a transport to notice it: return the typed timeout while
      // the reserved Lambda time remains for the audit write.
      const error: AppError = signal?.aborted
        ? { kind: 'retrieval/timeout', message: 'query request deadline exceeded' }
        : { kind: 'serving/unexpected', message: errorMessage(reason) };
      return { tier: classification.tier, result: err(error) };
    }
  }

  // freshness gate -> cost guard -> exact lookup -> generate -> Answer policy. One lane for every
  // question (D-53): each step either stops the request with a typed error or hands on to the next.
  private async steps(query: Query, { tier, identifiers }: QueryClassification): Promise<QueryOutcome> {
    // Pause admission comes first, so a paused request starts no lookup and no paid work. A stale
    // index never blocks (D-75): it answers and reports itself in `index`.
    const freshness = await this.deps.freshnessGate.authorizeAnswering();
    if (!freshness.ok) return { tier, result: freshness };
    const { index } = freshness.value;
    if (freshness.value.decision === 'blocked') {
      return { tier, index, result: err({ kind: 'freshness/paused', reason: freshness.value.reason }) };
    }
    // Cost guard BEFORE any lookup or model call (ADR-0007). Every fresh execution
    // consumes a new allowance, even when the caller repeats its request key.
    const auth = await this.deps.costGuard.authorizeAgenticCall();
    if (!auth.ok) return { tier, index, result: auth };
    if (auth.value.decision === 'blocked') {
      // Distinguish the two block causes so the audit log records the right kind.
      const kind = auth.value.cause === 'kill-switch' ? 'cost/kill-switch' : 'cost/over-cap';
      return { tier, index, result: err({ kind, reason: auth.value.reason }) };
    }
    // Exact lookup only on detected identifiers. D-98: a lookup fault fails soft. `related` is
    // decorative (D-53) and the answer never depends on it, so a malformed exact-index row or a
    // table outage must not turn an already-charged question into a 502. The fault is recorded
    // in `lookupFault` (audit only) and `related` is omitted.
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
