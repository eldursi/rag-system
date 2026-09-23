// Router module: implements the architecture's port-only orchestration layer for query
// handling. It chooses exact vs agentic paths, applies the cost guard before agentic calls,
// and routes every answer through AnswerPolicy so grounding/refusal is centralized.
import { err, type Result } from '../../core/result/result.js';
import type { Answer, Citation, Evidence, ExactMatch, Identifier, Passage, Query, QueryClassification, Tier } from '../../core/entities/entities.js';
import type { AppError, RetrievalError } from '../../core/errors/errors.js';
import type { RetrievalPort } from '../ports/retrieval-port.js';
import type { ExactLookupPort } from '../ports/exact-lookup-port.js';
import type { CostGuardPort } from '../ports/cost-guard-port.js';
import type { FreshnessGatePort } from '../ports/freshness-gate-port.js';
import type { LiveDataPort } from '../ports/live-data-port.js';
import type { AnswerPolicy } from '../answering/answer-policy.js';
import { classify } from './classifier.js';

// The Router orchestrates PORTS ONLY - it never calls AWS directly (docs/01 §6 rule). It is
// injected with adapters (real or fake), so the same logic runs in tests and in production.
export interface RouterDeps {
  readonly retrieval: RetrievalPort;
  readonly exactLookup: ExactLookupPort;
  readonly costGuard: CostGuardPort;
  readonly freshnessGate: FreshnessGatePort;
  readonly answerPolicy: AnswerPolicy;
  // Live Jira overlay (ticket #13, wired 2026-07-16): the exact tier enriches jira-key queries with
  // CURRENT issue status fetched live (Jira changes too fast to index) and merged FAIL-SOFT into the
  // doc evidence - a Jira outage degrades to a doc-only answer, never breaks it. In production the
  // adapter is a no-op until Jira credentials are configured (compose.ts); tests use FakeLiveData.
  readonly liveData: LiveDataPort;
}

export interface RouteOutcome {
  readonly tier: Tier;
  readonly result: Result<Answer, AppError>;
  // Set when the exact tier failed soft past a supplementary-retrieve error: the answer still
  // shipped from deterministic exact evidence, but the degradation is RECORDED (never silent) so
  // handler.ts can write it to the ADR-0009 audit log. Fail-soft is honest only if observable
  // (Codex review 2026-06-22, Findings 2 & 3) - this also surfaces retrieval/invalid-query, which
  // can hide a query-shaping or adapter-contract bug.
  readonly degraded?: boolean;
  readonly degradationKind?: RetrievalError['kind'];
  // How many passages the answered path actually retrieved (the denominator for the serving
  // layer's "context usage" figure - what share of retrieved context the answer cited). Set only
  // when an answer path ran (a finalise call); absent on pre-retrieval errors (cost block, exact
  // lookup failure) where no context was fetched. Metadata only - never changes routing.
  readonly retrievedPassages?: number;
  // The live Jira overlay was requested but the fetch soft-failed (Jira down/timed out), so the
  // answer shipped WITHOUT live enrichment. Recorded so the fail-soft is observable in the audit
  // log (never silent) - mirrors the exact-tier retrieval fail-soft discipline.
  readonly liveDegraded?: boolean;
}

// Managed generation (generateResponse=true): the real agentic adapter supplies the KB's
// synthesised answer in `evidence.generatedAnswer`. Prefer it; fall back to the top passage so
// the simple/exact paths - and the fakes - stay exercisable without a generation backend
// (GenerationPort was deleted - ADR-0012).
function synthesise(evidence: Evidence): string {
  return evidence.generatedAnswer ?? evidence.passages[0]?.text ?? '';
}

const EMPTY_EVIDENCE: Evidence = { passages: [], citations: [] };

// Turns live Jira issue contexts into Evidence passages so current ticket status flows through the
// SAME AnswerPolicy/citation path as documents - a grounded, citable "current status" line.
function liveContextToEvidence(contexts: readonly { issueKey: string; summary: string; status: string }[]): Evidence {
  const passages: Passage[] = contexts.map((c) => ({
    text: `Jira ${c.issueKey}: ${c.summary} (current status: ${c.status})`,
    title: `${c.issueKey} - live Jira status`,
  }));
  const citations: Citation[] = passages.map((p, i) => ({ startIndex: 0, endIndex: p.text.length, passageRef: i }));
  return { passages, citations };
}

// Wraps exact lookup hits in Evidence so the deterministic exact path can still satisfy
// Citation integrity (C1) and pass through the same AnswerPolicy as managed retrieval paths.
function exactMatchesToEvidence(matches: readonly ExactMatch[]): Evidence {
  return {
    passages: matches.map((m) => m.passage),
    citations: matches.map((m, i) => ({ startIndex: 0, endIndex: m.passage.text.length, passageRef: i })),
  };
}

// Appends secondary retrieval evidence after exact evidence and offsets passage references, so
// the exact tier matches the architecture's "ExactLookup + Retrieve" path without corrupting C1.
function appendEvidence(primary: Evidence, secondary: Evidence): Evidence {
  const offset = primary.passages.length;
  return {
    passages: [...primary.passages, ...secondary.passages],
    citations: [
      ...primary.citations,
      ...secondary.citations.map((c) => ({ ...c, passageRef: c.passageRef + offset })),
    ],
    trace: [...(primary.trace ?? []), ...(secondary.trace ?? [])],
  };
}

export class Router {
  // Keeps all concrete adapters injected at the composition root, preserving no-AWS-in-core
  // and making the same routing code executable against fakes in tests.
  constructor(private readonly deps: RouterDeps) {}

  // Routes one query and returns both the Result and selected tier, because ADR-0009 audit
  // logging needs the tier while normal callers only need the answer/error. Pure dispatch: classify,
  // then hand off to the tier-specific strategy - routeExact and routeAgentic each own their full
  // path end to end (docs §7 Tier 1/2 vs the agentic tier).
  async routeWithMetadata(query: Query): Promise<RouteOutcome> {
    const classification = classify(query);
    // Currency/pause admission happens before every lane. Exact Match is deliberately covered:
    // deterministic evidence is still unsafe when a withdrawal is pending or its source state is
    // unknown. Do this before lookup/retrieval/cost so a blocked request starts no paid work.
    const freshness = await this.deps.freshnessGate.authorizeAnswering();
    if (!freshness.ok) return this.finish(classification.tier, freshness);
    if (freshness.value.decision === 'blocked') {
      const kind = freshness.value.cause === 'paused' ? 'freshness/paused' : 'freshness/stale-or-unknown';
      return this.finish(classification.tier, err({ kind, reason: freshness.value.reason ?? 'answering is unavailable' }));
    }
    // EXACT tier: deterministic identifier lookup, no agentic spend.
    if (classification.tier === 'exact') {
      return this.routeExact(query, classification);
    }
    // AGENTIC tier: cost-guarded retrieval + generation.
    return this.routeAgentic(query, classification);
  }

  // Builds the RouteOutcome from a tier + Result, because ADR-0009 audit logging needs the tier on
  // every branch and `degradationKind` is set only on the exact-tier fail-soft path so the
  // degradation reaches the audit log (Findings 2 & 3).
  private finish(
    tier: Tier,
    result: Result<Answer, AppError>,
    opts: { degradationKind?: RetrievalError['kind']; retrievedPassages?: number; liveDegraded?: boolean } = {},
  ): RouteOutcome {
    return {
      tier,
      result,
      ...(opts.retrievedPassages !== undefined ? { retrievedPassages: opts.retrievedPassages } : {}),
      ...(opts.degradationKind ? { degraded: true, degradationKind: opts.degradationKind } : {}),
      ...(opts.liveDegraded ? { liveDegraded: true } : {}),
    };
  }

  // EXACT tier: deterministic identifier lookup, supplemented by simple Retrieve and the live Jira
  // overlay, no agentic spend. Extracted from routeWithMetadata (pure structural split - Tier 3 #9).
  private async routeExact(query: Query, classification: QueryClassification): Promise<RouteOutcome> {
    const tier = classification.tier;
    // Hard-fail on an ExactLookup backend failure: an identifier query must never silently
    // fall back to semantic retrieval in a high-accuracy system (Codex review 2026-06-22).
    const looked = await this.deps.exactLookup.lookup(classification.identifiers);
    if (!looked.ok) return this.finish(tier, looked);
    const exactEvidence = exactMatchesToEvidence(looked.value);
    // Live Jira overlay (ticket #13): current status for any jira-key in the query, FAIL-SOFT.
    const live = await this.liveOverlay(classification.identifiers);
    // Supplementary simple Retrieve enriches the exact hit (docs §7 Tier 2).
    const retrieved = await this.deps.retrieval.retrieve(query, 'simple');
    if (retrieved.ok) {
      // Lead with the LIVE status so the freshest fact (current Jira status) becomes the answer
      // TEXT - synthesise() takes passages[0], so appending live LAST would leave it a mere
      // citation while the stale indexed doc answered (Codex review High). Docs + supplementary
      // retrieval follow as supporting citations. With no jira-key (or a soft-failed fetch),
      // live.evidence is empty and the exact doc leads exactly as before.
      const evidence = appendEvidence(live.evidence, appendEvidence(exactEvidence, retrieved.value));
      return this.finish(tier, await this.deps.answerPolicy.finalise(query.text, synthesise(evidence), evidence), {
        retrievedPassages: evidence.passages.length,
        liveDegraded: live.degraded,
      });
    }
    // Fail-soft ONLY on TRANSIENT errors (timeout / backend-unavailable): a deterministic
    // identifier hit must survive a retrieval hiccup (high-accuracy bar). Permanent/contract
    // errors (invalid-query = our query shaping; permanent = IAM/wrong-KB) are SURFACED, not
    // masked - degrading past them would hide the bug indefinitely (Codex review 2026-06-22,
    // H2, escalating the earlier Finding 3). When we DO degrade, the kind is recorded on the
    // RouteOutcome so it lands in the ADR-0009 audit log - fail-soft must be observable, not
    // silent. We do NOT fabricate a TraceEvent: per the glossary TraceEvent is the managed
    // agentic/Guardrails loop's record, not the Router's.
    const transient =
      retrieved.error.kind === 'retrieval/timeout' ||
      retrieved.error.kind === 'retrieval/backend-unavailable';
    // Fail soft ONLY when we actually have exact evidence to fall back on. With miss-as-omission
    // in the exact-lookup adapter, a total exact miss + a failed supplementary Retrieve has
    // NOTHING to answer from - emitting a blank/refusal would hide the retrieval failure, so
    // surface the error instead (Codex review 2026-06-22, H). Non-transient errors always surface.
    if (transient && looked.value.length > 0) {
      // Still merge the live overlay so a Jira-enriched answer survives a retrieval hiccup - and
      // lead with it (same reason as the ok branch: synthesise() takes passages[0]).
      const evidence = appendEvidence(live.evidence, exactEvidence);
      return this.finish(
        tier,
        await this.deps.answerPolicy.finalise(query.text, synthesise(evidence), evidence),
        { degradationKind: retrieved.error.kind, retrievedPassages: evidence.passages.length, liveDegraded: live.degraded },
      );
    }
    // Non-transient (surfaced) supplementary error: no answer ships, but still carry liveDegraded
    // so a concurrent Jira soft-failure remains observable in the audit record (Codex review
    // Medium - finish(retrieved) previously dropped it).
    return this.finish(tier, retrieved, { liveDegraded: live.degraded });
  }

  // AGENTIC tier: cost guard BEFORE the call (invariant B1 / ADR-0007), then retrieve + finalise.
  // Extracted from routeWithMetadata (pure structural split - Tier 3 #9).
  private async routeAgentic(
    query: Query,
    classification: QueryClassification,
  ): Promise<RouteOutcome> {
    const tier = classification.tier;
    // Every fresh retrieval/generation execution consumes a new allowance, even when the caller
    // repeats its request key. The key remains transport/audit correlation, not a free-replay key.
    const auth = await this.deps.costGuard.authorizeAgenticCall();
    if (!auth.ok) return this.finish(tier, auth);
    if (auth.value.decision === 'blocked') {
      // Distinguish the two block causes so the audit log records the right kind (Codex L5).
      const kind = auth.value.cause === 'kill-switch' ? 'cost/kill-switch' : 'cost/over-cap';
      return this.finish(tier, err({ kind, reason: auth.value.reason }));
    }

    const retrieved = await this.deps.retrieval.retrieve(query, classification.mode);
    if (!retrieved.ok) return this.finish(tier, retrieved);
    return this.finish(
      tier,
      await this.deps.answerPolicy.finalise(query.text, synthesise(retrieved.value), retrieved.value),
      { retrievedPassages: retrieved.value.passages.length },
    );
  }

  // Fetches the live Jira overlay for any jira-key identifiers, FAIL-SOFT (ticket #13): a Jira
  // outage returns empty evidence with degraded=true so the answer still ships from documents, and
  // the degradation is recorded (observable). No jira-key => nothing fetched (never touches Jira).
  private async liveOverlay(identifiers: readonly Identifier[]): Promise<{ evidence: Evidence; degraded: boolean }> {
    const keys = identifiers.filter((i) => i.kind === 'jira-key').map((i) => i.value);
    if (keys.length === 0) return { evidence: EMPTY_EVIDENCE, degraded: false };
    const live = await this.deps.liveData.fetch(keys);
    if (!live.ok) return { evidence: EMPTY_EVIDENCE, degraded: true }; // Jira down/timed out -> doc-only
    return { evidence: liveContextToEvidence(live.value), degraded: false };
  }

  // Provides the narrow answer/error API for tests and future callers that do not need audit
  // metadata, while keeping routeWithMetadata as the serving-layer path.
  async route(query: Query): Promise<Result<Answer, AppError>> {
    return (await this.routeWithMetadata(query)).result;
  }
}
