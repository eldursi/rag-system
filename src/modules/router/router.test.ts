// Query pipeline tests (D-69): drive the Router through the serving seam, `handleQuery`, on fake
// adapters - a request in, a response and an audit record out. Cases that only restated a handler
// test (over-cap 429, graceful refusal, a fresh allowance per retry) live in handler.test.ts.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Router, type RouterDeps } from './router.js';
import { handleQuery, type QueryResponse } from '../serving/handler.js';
import type { SessionBinding } from '../serving/session-binding.js';
import { AnswerPolicy } from '../answering/answer-policy.js';
import { FakeAnswerGeneration } from '../../adapters/fake/fake-answer-generation.js';
import { FakeExactLookup } from '../../adapters/fake/fake-exact-lookup.js';
import { FakeCostGuard } from '../../adapters/fake/fake-cost-guard.js';
import { FakeGrounding } from '../../adapters/fake/fake-grounding.js';
import { FakeFreshnessGate } from '../../adapters/fake/fake-freshness-gate.js';
import { FakeAuditLog } from '../../adapters/fake/fake-audit-log.js';
import { ok, err } from '../../core/result/result.js';
import type { AnswerGenerationPort } from '../ports/answer-generation-port.js';
import type { ExactLookupPort } from '../ports/exact-lookup-port.js';
import type { CostGuardPort } from '../ports/cost-guard-port.js';

const EXACT_CONTRACT_FIXTURE = JSON.parse(
  readFileSync(new URL('../../../ingestion/tests/fixtures/exact_index_contract.json', import.meta.url), 'utf8'),
) as {
  identifier: { kind: 'route'; value: '/checkout' };
  exact_row: { text: string; title: string; sourceUri: string };
};

// Builds default Router dependencies with override hooks so each test can isolate one branch
// without duplicating the fake graph.
function deps(overrides: Partial<RouterDeps> = {}): RouterDeps {
  return {
    generation: new FakeAnswerGeneration(),
    exactLookup: new FakeExactLookup(),
    costGuard: new FakeCostGuard(),
    freshnessGate: new FakeFreshnessGate(),
    answerPolicy: new AnswerPolicy(new FakeGrounding(true)),
    ...overrides,
  };
}

// One request through the serving seam.
function ask(router: Router, text: string): Promise<QueryResponse> {
  return handleQuery(router, new FakeAuditLog(), { text, idempotencyKey: 'pipeline-test' });
}

function kindOf(res: QueryResponse): string | undefined {
  return 'kind' in res.body ? res.body.kind : undefined;
}

describe('Query pipeline (at handleQuery, on fakes)', () => {
  // D-53: every question takes the answer lane - generated, Answer policy, daily cap. These four
  // used to match loose identifier patterns ("read/write" and "ci/cd" as repos, "UTF-8" and
  // "EU-WEST-1" as Jira keys) and were answered with the top exact chunk and no model call.
  it('generates and grounds an answer for questions that look like identifiers', async () => {
    let generations = 0;
    const generation: AnswerGenerationPort = {
      async generate() {
        generations += 1;
        return ok({ ...FakeAnswerGeneration.defaultDraft(), text: 'Generated answer.' });
      },
    };
    const router = new Router(deps({ generation }));
    for (const text of [
      'How do I get read/write access?',
      'How does our ci/cd deploy?',
      'Why is the file not UTF-8?',
      'Which services run in EU-WEST-1?',
    ]) {
      const res = await ask(router, text);
      expect(res.status, text).toBe(200);
      expect(res.body, text).toMatchObject({ lane: 'answer', answer: 'Generated answer.', refused: false });
    }
    expect(generations).toBe(4);
  });

  // The exact lookup still runs, but its hit is a link, never Evidence: RetrieveAndGenerate
  // generates only from Knowledge Base retrieval and cannot take caller-supplied passages.
  it('returns an uncited exact hit under related, not as a citation', async () => {
    const exactLookup: ExactLookupPort = {
      async lookup() {
        return ok([{
          identifier: EXACT_CONTRACT_FIXTURE.identifier,
          passage: {
            text: EXACT_CONTRACT_FIXTURE.exact_row.text,
            title: EXACT_CONTRACT_FIXTURE.exact_row.title,
            sourceUri: EXACT_CONTRACT_FIXTURE.exact_row.sourceUri,
          },
        }]);
      },
    };
    const res = await ask(new Router(deps({ exactLookup })), 'Explain /checkout');

    if (!('answer' in res.body)) throw new Error('expected an answer body');
    expect(res.body.related).toEqual([
      { title: EXACT_CONTRACT_FIXTURE.exact_row.title, url: EXACT_CONTRACT_FIXTURE.exact_row.sourceUri },
    ]);
    expect(res.body.citations.map((c) => c.sourceUri)).not.toContain(EXACT_CONTRACT_FIXTURE.exact_row.sourceUri);
    expect(res.body.citations.map((c) => c.snippet)).not.toContain(EXACT_CONTRACT_FIXTURE.exact_row.text);
  });

  it('does not repeat an exact hit under related when the answer already cites it', async () => {
    const cited = FakeAnswerGeneration.defaultDraft().evidence.passages[0];
    const exactLookup: ExactLookupPort = {
      async lookup(identifiers) {
        return ok([{ identifier: identifiers[0], passage: cited }]);
      },
    };
    const res = await ask(new Router(deps({ exactLookup })), 'status of PROJ-1234');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ related: [] });
  });

  // Live defect D2 (2026-11-26): a citation's sourceUri is the page URL and its key the S3 object
  // key; the exact row holds the same page URL, so the cited page is not repeated under related.
  it('does not list a cited page under related when the exact hit has the same page URL', async () => {
    const pageUrl = 'https://gitlab.example.com/meridian/handbook/-/blob/main/engineering/incident-response.md';
    const generation: AnswerGenerationPort = {
      async generate() {
        const draft = FakeAnswerGeneration.defaultDraft();
        return ok({
          ...draft,
          evidence: {
            ...draft.evidence,
            passages: [{ text: 'Page the on-call engineer.', sourceUri: pageUrl, key: 'gitlab/handbook/engineering/incident-response.md', title: 'Incident Response Runbook' }],
            citations: [{ startIndex: 0, endIndex: 5, passageRef: 0 }],
          },
        });
      },
    };
    const exactLookup: ExactLookupPort = {
      async lookup(identifiers) {
        return ok([{ identifier: identifiers[0], passage: { text: 'Exact row text', sourceUri: pageUrl, title: 'Incident Response Runbook' } }]);
      },
    };
    const res = await ask(new Router(deps({ generation, exactLookup })), 'status of PROJ-1234');
    if (!('answer' in res.body)) throw new Error('expected an answer body');
    expect(res.body.citations.map((c) => c.sourceUri)).toEqual([pageUrl]);
    expect(res.body.related).toEqual([]);
  });

  it('charges the daily cap for an identifier question like any other', async () => {
    const router = new Router(deps({ costGuard: new FakeCostGuard(1) }));
    const first = await ask(router, 'status of PROJ-1234');
    const second = await ask(router, 'status of PROJ-1234');
    expect(first.status).toBe(200);
    expect(kindOf(second)).toBe('cost/over-cap');
  });

  it('blocks before the exact lookup while the operator pause is on', async () => {
    let lookupCalls = 0;
    const exactLookup: ExactLookupPort = { async lookup() { lookupCalls += 1; return ok([]); } };
    const router = new Router(deps({ freshnessGate: new FakeFreshnessGate('paused'), exactLookup }));
    const res = await ask(router, 'Explain /checkout');
    expect(kindOf(res)).toBe('freshness/paused');
    expect(lookupCalls).toBe(0);
  });

  // The dependency-OUTAGE paths. Every "the dependency SAID NO" path (over-cap, kill-switch,
  // paused, ungrounded) has a purpose-built test; "the dependency BROKE" paths need their
  // own, because an outage is precisely when these run. Each must surface a typed error, never an
  // answer and never a throw.
  // D-98: the exact lookup only feeds `related`, which is decorative (D-53); the answer never
  // depends on it. So a lookup fault - a malformed exact-index row or a table outage - fails soft:
  // the question is answered without `related`, and the fault goes on the audit record only.
  for (const [what, message] of [
    ['a malformed exact-index row', 'exact-index row route#/checkout is missing text'],
    ['an exact-lookup table outage', 'ddb down'],
  ] as const) {
    it(`answers without related links on ${what}, and audits the fault (D-98)`, async () => {
      let generations = 0;
      const generation: AnswerGenerationPort = {
        async generate() { generations += 1; return ok(FakeAnswerGeneration.defaultDraft()); },
      };
      const exactLookup: ExactLookupPort = {
        async lookup() { return err({ kind: 'lookup/backend-unavailable', message }); },
      };
      const audit = new FakeAuditLog();
      const res = await handleQuery(new Router(deps({ exactLookup, generation })), audit, {
        text: 'Explain /checkout',
        idempotencyKey: 'pipeline-test',
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ refused: false, related: [] });
      expect(JSON.stringify(res.body)).not.toContain(message);
      expect(res.body).not.toHaveProperty('lookupFault');
      expect(generations).toBe(1);
      expect(audit.events).toHaveLength(1);
      expect(audit.events[0]).toMatchObject({ outcome: 'answered', status: 200, lookupFault: message });
    });
  }

  it('records no lookup fault on a healthy lookup', async () => {
    const audit = new FakeAuditLog();
    await handleQuery(new Router(deps()), audit, { text: 'Explain /checkout', idempotencyKey: 'pipeline-test' });
    expect(audit.events[0]?.lookupFault).toBeUndefined();
  });

  // No fail-soft any more: the answer always comes from generation, so a retrieval failure on an
  // identifier question is surfaced like any other (D-53).
  it('surfaces a typed error when the retrieval backend is down, rather than answering', async () => {
    const generation: AnswerGenerationPort = {
      async generate() { return err({ kind: 'retrieval/backend-unavailable', message: 'bedrock down' }); },
    };
    for (const text of ['How does checkout work?', 'status of PROJ-1234']) {
      const res = await ask(new Router(deps({ generation })), text);
      expect(kindOf(res), text).toBe('retrieval/backend-unavailable');
    }
  });

  // A DynamoDB outage returns `freshness/backend-unavailable`, and the safe reading of "I cannot
  // tell you whether the corpus is current" is the same as "it is not" - an unreadable
  // pause record or a failed control read still blocks (503), because neither proves the pause is off (D-75).
  it('refuses when the freshness gate itself fails, and starts no paid work', async () => {
    let authorizations = 0;
    let lookupCalls = 0;
    const costGuard: CostGuardPort = { async authorizeAgenticCall() { authorizations += 1; return ok({ decision: 'allowed' }); } };
    const exactLookup: ExactLookupPort = { async lookup() { lookupCalls += 1; return ok([]); } };
    const router = new Router(deps({ freshnessGate: new FakeFreshnessGate('unavailable'), costGuard, exactLookup }));

    const plain = await ask(router, 'How does checkout work?');
    const identifier = await ask(router, 'Explain /checkout');

    expect(kindOf(plain)).toBe('freshness/backend-unavailable');
    expect(kindOf(identifier)).toBe('freshness/backend-unavailable');
    expect(authorizations).toBe(0);
    expect(lookupCalls).toBe(0);
  });

  // D-75: a stale index no longer blocks. It answers through the whole pipeline, cost guard included.
  it('answers from a stale index and still meters the cost guard', async () => {
    let authorizations = 0;
    const costGuard: CostGuardPort = { async authorizeAgenticCall() { authorizations += 1; return ok({ decision: 'allowed' }); } };
    const res = await ask(new Router(deps({ freshnessGate: new FakeFreshnessGate('stale'), costGuard })), 'How does checkout work?');
    expect(res.status).toBe(200);
    expect(authorizations).toBe(1);
  });

  // D-180 (Codex C10): 1 daily-cap unit per /query, whatever the retriever did inside. A hybrid
  // retrieval, and a hybrid retrieval that fell back to vector-only, each take exactly 1 counter call.
  it('meters a hybrid answer and a hybrid fallback with exactly 1 cost-guard call each', async () => {
    for (const retrieval of [{ mode: 'hybrid' as const }, { mode: 'hybrid' as const, fallback: true as const }]) {
      let authorizations = 0;
      const costGuard: CostGuardPort = { async authorizeAgenticCall() { authorizations += 1; return ok({ decision: 'allowed' }); } };
      const generation = new FakeAnswerGeneration({ ...FakeAnswerGeneration.defaultDraft(), retrieval });
      const res = await ask(new Router(deps({ generation, costGuard })), 'What is IDN-412?');
      expect(res.status, JSON.stringify(retrieval)).toBe(200);
      expect(authorizations, JSON.stringify(retrieval)).toBe(1);
    }
  });

  // A kill-switch block surfaces as cost/kill-switch (not cost/over-cap), so the audit log
  // records the right cause.
  it('maps a kill-switch block to cost/kill-switch', async () => {
    const res = await ask(new Router(deps({ costGuard: new FakeCostGuard(2000, true) })), 'how does billing work end to end?');
    expect(res.status).toBe(429);
    expect(kindOf(res)).toBe('cost/kill-switch');
  });

  // An admission result can be ambiguous at the network boundary. Do not try retrieval after a
  // typed CostGuard failure: the transaction might have committed and blind work would be unpaid.
  it('does not start retrieval after an ambiguous cost-guard failure', async () => {
    let retrievalCalls = 0;
    const unavailable: CostGuardPort = {
      async authorizeAgenticCall() {
        return err({ kind: 'cost/backend-unavailable', message: 'admission outcome unknown' });
      },
    };
    const generation: AnswerGenerationPort = {
      async generate() {
        retrievalCalls += 1;
        return new FakeAnswerGeneration().generate({ text: 'unused' });
      },
    };
    const res = await ask(new Router(deps({ costGuard: unavailable, generation })), 'how does billing work end to end?');
    expect(kindOf(res)).toBe('cost/backend-unavailable');
    expect(retrievalCalls).toBe(0);
  });
});

// Ticket 70 (D-120): continuing a conversation. The caller's session id reaches the generation
// engine; the engine's session comes back in the answer and in the audit record; every turn still
// ends in the Answer policy and takes one cost-guard unit.
describe('Query pipeline - conversations (ticket 70, D-120)', () => {
  // `shasum -a 256` of the 2 ids (D-122): the audit record keeps this, never the id itself.
  const SESS_1_SHA256 = 'abe633f3a47a2758174eabe9160daf36c4b1a33e8642ebf96e8f91c3fcbd5f9c';
  const SESS_NEW_SHA256 = 'c111347658f47333fa9b28e2c22916796238909b8459d9e198179b4e1950d904';

  // A generation engine that records what it was asked and answers in the given session.
  function sessionEngine(session?: { id: string; restarted: boolean }) {
    const asked: { text: string; sessionId?: string }[] = [];
    const generation: AnswerGenerationPort = {
      async generate(query) {
        asked.push({ text: query.text, ...(query.sessionId !== undefined ? { sessionId: query.sessionId } : {}) });
        return ok({ ...FakeAnswerGeneration.defaultDraft(), ...(session ? { session } : {}) });
      },
    };
    return { generation, asked };
  }

  function askIn(router: Router, audit: FakeAuditLog, text: string, sessionId?: string): Promise<QueryResponse> {
    return handleQuery(router, audit, { text, idempotencyKey: 'conversation-test', ...(sessionId ? { sessionId } : {}) });
  }

  it('hands the caller session to generation and returns the session the turn ended in', async () => {
    const { generation, asked } = sessionEngine({ id: 'sess-1', restarted: false });
    const audit = new FakeAuditLog();
    const res = await askIn(new Router(deps({ generation })), audit, 'and for production?', 'sess-1');

    expect(asked).toEqual([{ text: 'and for production?', sessionId: 'sess-1' }]);
    expect(res.status).toBe(200);
    expect('sessionId' in res.body && res.body.sessionId).toBe('sess-1');
    expect(audit.events[0]).toMatchObject({ sessionHash: SESS_1_SHA256, sessionRestarted: false });
  });

  it('records a restarted session in the audit record only', async () => {
    const { generation } = sessionEngine({ id: 'sess-new', restarted: true });
    const audit = new FakeAuditLog();
    const res = await askIn(new Router(deps({ generation })), audit, 'and for production?', 'sess-expired');

    expect('sessionId' in res.body && res.body.sessionId).toBe('sess-new');
    expect(res.body).not.toHaveProperty('sessionRestarted');
    expect(audit.events[0]).toMatchObject({ sessionHash: SESS_NEW_SHA256, sessionRestarted: true });
  });

  it('a refused follow-up still returns its session, and grounding saw the follow-up as typed', async () => {
    const { generation } = sessionEngine({ id: 'sess-1', restarted: false });
    const checked: string[] = [];
    const grounding = {
      async check(query: string) {
        checked.push(query);
        return ok({ grounded: false, trace: [] });
      },
    };
    const res = await askIn(new Router(deps({ generation, answerPolicy: new AnswerPolicy(grounding) })), new FakeAuditLog(), 'and the other one?', 'sess-1');

    expect('refused' in res.body && res.body.refused).toBe(true);
    expect('sessionId' in res.body && res.body.sessionId).toBe('sess-1');
    expect(checked).toEqual(['and the other one?']);
  });

  it('an engine without sessions (the Converse path) returns no sessionId', async () => {
    const { generation, asked } = sessionEngine(undefined);
    const audit = new FakeAuditLog();
    const res = await askIn(new Router(deps({ generation })), audit, 'and for production?', 'sess-1');

    expect(asked[0]?.sessionId).toBe('sess-1');
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('sessionId');
    expect(audit.events[0]?.sessionHash).toBeUndefined();
  });

  it('an error before generation returns no sessionId, so the caller keeps its own', async () => {
    const { generation, asked } = sessionEngine({ id: 'sess-1', restarted: false });
    const res = await askIn(new Router(deps({ generation, freshnessGate: new FakeFreshnessGate('paused') })), new FakeAuditLog(), 'q', 'sess-1');

    expect(res.status).toBe(503);
    expect(res.body).not.toHaveProperty('sessionId');
    expect(asked).toHaveLength(0);
  });

  it('every turn of a conversation takes one cost-guard unit: the third turn on a cap of 2 is refused 429', async () => {
    const { generation } = sessionEngine({ id: 'sess-1', restarted: false });
    const router = new Router(deps({ generation, costGuard: new FakeCostGuard(2) }));
    const audit = new FakeAuditLog();

    expect((await askIn(router, audit, 'first question')).status).toBe(200);
    expect((await askIn(router, audit, 'a follow-up', 'sess-1')).status).toBe(200);
    expect((await askIn(router, audit, 'another follow-up', 'sess-1')).status).toBe(429);
  });
});

// D-122 (Codex review H1): in mode `secret-header` the session is bound to the signed-in user. The
// edge passes a SessionBinding: the caller (`x-rag-user`, set by the trusted Backstage plugin) and
// the proxy secret. The caller then gets a sealed session token, not Bedrock's raw id, and a token
// sealed for someone else starts a new session instead of continuing theirs.
describe('Query pipeline - a session bound to its owner (D-122)', () => {
  const SECRET = 'proxy-secret-value';
  const alice: SessionBinding = { owner: 'hash-of-alice', secret: SECRET };
  const bob: SessionBinding = { owner: 'hash-of-bob', secret: SECRET };

  function engine() {
    const asked: (string | undefined)[] = [];
    const generation: AnswerGenerationPort = {
      async generate(query) {
        asked.push(query.sessionId);
        return ok({ ...FakeAnswerGeneration.defaultDraft(), session: { id: 'sess-1', restarted: false } });
      },
    };
    return { generation, asked };
  }

  async function turn(router: Router, audit: FakeAuditLog, binding: SessionBinding, sessionId?: string) {
    const res = await handleQuery(router, audit, { text: 'q', idempotencyKey: 'bound', ...(sessionId ? { sessionId } : {}) }, binding);
    return 'sessionId' in res.body ? res.body.sessionId : undefined;
  }

  it('the owner gets a sealed token, not the raw id, and the token continues the same Bedrock session', async () => {
    const { generation, asked } = engine();
    const router = new Router(deps({ generation }));
    const audit = new FakeAuditLog();

    const token = await turn(router, audit, alice);
    expect(token).toBeDefined();
    expect(token).not.toBe('sess-1');
    expect(await turn(router, audit, alice, token)).toBe(token);
    expect(asked).toEqual([undefined, 'sess-1']);
    expect(audit.events[1]).toMatchObject({ sessionRestarted: false });
    expect(audit.events[1]?.sessionOwnerMismatch).toBeUndefined();
  });

  it("another user's token starts a new session: 200, never a 4xx, and the mismatch is in the audit record", async () => {
    const { generation, asked } = engine();
    const router = new Router(deps({ generation }));
    const audit = new FakeAuditLog();
    const alicesToken = await turn(router, audit, alice);

    const res = await handleQuery(router, audit, { text: 'q', idempotencyKey: 'bound', ...(alicesToken ? { sessionId: alicesToken } : {}) }, bob);
    expect(res.status).toBe(200);
    expect(asked[1]).toBeUndefined();
    expect(audit.events[1]).toMatchObject({ sessionOwnerMismatch: true, sessionRestarted: true });
    // Bob gets his own token for the new session, which is not Alice's.
    expect('sessionId' in res.body && res.body.sessionId).not.toBe(alicesToken);
  });

  it("the raw Bedrock id, for example copied from an old record, does not continue anyone's session", async () => {
    const { generation, asked } = engine();
    const audit = new FakeAuditLog();
    await turn(new Router(deps({ generation })), audit, alice, 'sess-1');
    expect(asked).toEqual([undefined]);
    expect(audit.events[0]).toMatchObject({ sessionOwnerMismatch: true, sessionRestarted: true });
  });

  it('a token sealed with another secret (a replaced proxy secret) starts a new session', async () => {
    const { generation, asked } = engine();
    const router = new Router(deps({ generation }));
    const oldToken = await turn(router, new FakeAuditLog(), { owner: alice.owner, secret: 'old-secret' });
    await turn(router, new FakeAuditLog(), alice, oldToken);
    expect(asked).toEqual([undefined, undefined]);
  });

  it('the audit record keeps neither the raw id nor the token, only the SHA-256 of the id', async () => {
    const { generation } = engine();
    const audit = new FakeAuditLog();
    const token = await turn(new Router(deps({ generation })), audit, alice);
    const record = JSON.stringify(audit.events[0]);
    expect(record).not.toContain('sess-1');
    expect(record).not.toContain(String(token));
    expect(audit.events[0]?.sessionHash).toBe('abe633f3a47a2758174eabe9160daf36c4b1a33e8642ebf96e8f91c3fcbd5f9c');
  });
});
