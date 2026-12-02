// Answer path tests: drive the Router through the serving entry, `handleQuery`, on fake implementations.
// Identifier look-alikes, over-cap 429, graceful refusal and a fresh allowance per retry are in
// handler.test.ts.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Router, type RouterDeps } from './router.js';
import { handleQuery, type QueryResponse } from '../serving/handler.js';
import type { SessionBinding } from '../serving/session-binding.js';
import { AnswerPolicy } from '../answering/answer-policy.js';
import { FakeAnswerGeneration } from '../../implementations/fake/fake-answer-generation.js';
import { FakeExactLookup } from '../../implementations/fake/fake-exact-lookup.js';
import { FakeCostGuard } from '../../implementations/fake/fake-cost-guard.js';
import { FakeGrounding } from '../../implementations/fake/fake-grounding.js';
import { FakeFreshnessCheck } from '../../implementations/fake/fake-freshness-check.js';
import { FakeAuditLog } from '../../implementations/fake/fake-audit-log.js';
import { ok, err } from '../../core/result/result.js';
import { Conversation } from '../conversation/conversation.js';
import { FakeConversationStore } from '../../implementations/fake/fake-conversation-store.js';
import { FakeNonAnswerCheck } from '../../implementations/fake/fake-non-answer-check.js';
import type { RecordedTurn, Turn } from '../interfaces/conversation-store.js';
import type { Draft } from '../../core/entities/entities.js';
import type { AnswerGeneration } from '../interfaces/answer-generation.js';
import type { ExactLookup } from '../interfaces/exact-lookup.js';
import type { CostGuard } from '../interfaces/cost-guard.js';

const EXACT_CONTRACT_FIXTURE = JSON.parse(
  readFileSync(new URL('../../../ingestion/tests/fixtures/exact_index_contract.json', import.meta.url), 'utf8'),
) as {
  identifier: { kind: 'route'; value: '/checkout' };
  exact_row: { title: string; sourceUri: string };
};

// Builds default Router dependencies with override hooks so each test can isolate one branch
// without duplicating the fake graph.
function deps(overrides: Partial<RouterDeps> = {}): RouterDeps {
  return {
    generation: new FakeAnswerGeneration(),
    exactLookup: new FakeExactLookup(),
    costGuard: new FakeCostGuard(),
    freshnessCheck: new FakeFreshnessCheck(),
    answerPolicy: new AnswerPolicy(new FakeGrounding(true)),
    ...overrides,
  };
}

// One request through the serving entry.
function ask(router: Router, text: string): Promise<QueryResponse> {
  return handleQuery(router, new FakeAuditLog(), { text });
}

function kindOf(res: QueryResponse): string | undefined {
  return 'kind' in res.body ? res.body.kind : undefined;
}

describe('Answer path (at handleQuery, on fakes)', () => {
  // The exact lookup still runs, but its hit is a link, never Evidence (D-98): the answer is
  // generated and grounded only on what retrieval returned.
  it('returns an uncited exact hit under related, not as a citation', async () => {
    const exactLookup: ExactLookup = {
      async lookup() {
        return ok([{
          identifier: EXACT_CONTRACT_FIXTURE.identifier,
          title: EXACT_CONTRACT_FIXTURE.exact_row.title,
          sourceUri: EXACT_CONTRACT_FIXTURE.exact_row.sourceUri,
        }]);
      },
    };
    const res = await ask(new Router(deps({ exactLookup })), 'Explain /checkout');

    if (!('answer' in res.body)) throw new Error('expected an answer body');
    expect(res.body.related).toEqual([
      { title: EXACT_CONTRACT_FIXTURE.exact_row.title, url: EXACT_CONTRACT_FIXTURE.exact_row.sourceUri },
    ]);
    expect(res.body.citations.map((c) => c.sourceUri)).not.toContain(EXACT_CONTRACT_FIXTURE.exact_row.sourceUri);
  });

  it('returns related links for two documents sharing an identifier', async () => {
    const exactLookup: ExactLookup = {
      async lookup(identifiers) {
        return ok([
          { identifier: identifiers[0], title: 'Project A', sourceUri: 'https://example.test/a' },
          { identifier: identifiers[0], title: 'Project B', sourceUri: 'https://example.test/b' },
        ]);
      },
    };
    const res = await ask(new Router(deps({ exactLookup })), 'status of PROJ-1234');
    expect(res.body).toMatchObject({ related: [
      { title: 'Project A', url: 'https://example.test/a' },
      { title: 'Project B', url: 'https://example.test/b' },
    ] });
  });

  it('does not repeat an exact hit under related when the answer already cites it', async () => {
    const cited = FakeAnswerGeneration.defaultDraft().evidence.passages[0];
    const exactLookup: ExactLookup = {
      async lookup(identifiers) {
        return ok([{ identifier: identifiers[0], title: cited.title, sourceUri: cited.sourceUri }]);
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
    const generation: AnswerGeneration = {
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
    const exactLookup: ExactLookup = {
      async lookup(identifiers) {
        return ok([{ identifier: identifiers[0], sourceUri: pageUrl, title: 'Incident Response Runbook' }]);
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

  it('blocks before the exact lookup while the Content pause is on', async () => {
    let lookupCalls = 0;
    const exactLookup: ExactLookup = { async lookup() { lookupCalls += 1; return ok([]); } };
    const router = new Router(deps({ freshnessCheck: new FakeFreshnessCheck('paused'), exactLookup }));
    const res = await ask(router, 'Explain /checkout');
    expect(kindOf(res)).toBe('content/paused');
    expect(lookupCalls).toBe(0);
  });

  // The dependency-OUTAGE paths. Every "the dependency SAID NO" path (over-cap, Spend stop,
  // paused, ungrounded) has a purpose-built test; "the dependency BROKE" paths need their
  // own, because an outage is precisely when these run. Each must surface a typed error, never an
  // answer and never a throw.
  // The exact lookup only feeds `related`, which is decorative; the answer never
  // depends on it. So a lookup fault - a malformed exact-index row or a table outage - lets the answer continue without it:
  // the question is answered without `related`, and the fault goes on the audit record only.
  for (const [what, message] of [
    ['a malformed exact-index row', 'exact-index row route#/checkout is missing text'],
    ['an exact-lookup table outage', 'ddb down'],
  ] as const) {
    it(`answers without related links on ${what}, and audits the fault`, async () => {
      let generations = 0;
      const generation: AnswerGeneration = {
        async generate() { generations += 1; return ok(FakeAnswerGeneration.defaultDraft()); },
      };
      const exactLookup: ExactLookup = {
        async lookup() { return err({ kind: 'lookup/backend-unavailable', message }); },
      };
      const audit = new FakeAuditLog();
      const res = await handleQuery(new Router(deps({ exactLookup, generation })), audit, {
        text: 'Explain /checkout',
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
    await handleQuery(new Router(deps()), audit, { text: 'Explain /checkout' });
    expect(audit.events[0]?.lookupFault).toBeUndefined();
  });

  // No continuing without it any more: the answer always comes from generation, so a retrieval failure on an
  // identifier question is surfaced like any other.
  it('surfaces a typed error when the retrieval backend is down, rather than answering', async () => {
    const generation: AnswerGeneration = {
      async generate() { return err({ kind: 'retrieval/backend-unavailable', message: 'bedrock down' }); },
    };
    for (const text of ['How does checkout work?', 'status of PROJ-1234']) {
      const res = await ask(new Router(deps({ generation })), text);
      expect(kindOf(res), text).toBe('retrieval/backend-unavailable');
    }
  });

  // A DynamoDB outage returns `freshness/backend-unavailable`, and the safe reading of "I cannot
  // tell you whether the corpus is current" is the same as "it is not" - an unreadable
  // pause record or a failed control read still blocks (503), because neither proves the pause is off.
  it('refuses when the freshness check itself fails, and starts no paid work', async () => {
    let authorizations = 0;
    let lookupCalls = 0;
    const costGuard: CostGuard = { async authorizeAnswer() { authorizations += 1; return ok({ decision: 'allowed' }); } };
    const exactLookup: ExactLookup = { async lookup() { lookupCalls += 1; return ok([]); } };
    const router = new Router(deps({ freshnessCheck: new FakeFreshnessCheck('unavailable'), costGuard, exactLookup }));

    const plain = await ask(router, 'How does checkout work?');
    const identifier = await ask(router, 'Explain /checkout');

    expect(kindOf(plain)).toBe('freshness/backend-unavailable');
    expect(kindOf(identifier)).toBe('freshness/backend-unavailable');
    expect(authorizations).toBe(0);
    expect(lookupCalls).toBe(0);
  });

  // A stale index no longer blocks. It answers through the whole pipeline, cost guard included.
  it('answers from a stale index and still meters the cost guard', async () => {
    let authorizations = 0;
    const costGuard: CostGuard = { async authorizeAnswer() { authorizations += 1; return ok({ decision: 'allowed' }); } };
    const res = await ask(new Router(deps({ freshnessCheck: new FakeFreshnessCheck('stale'), costGuard })), 'How does checkout work?');
    expect(res.status).toBe(200);
    expect(authorizations).toBe(1);
  });

  // 1 daily-cap unit per /query, whatever the retriever did inside. A hybrid
  // retrieval, and a hybrid retrieval that fell back to vector-only, each take exactly 1 counter call.
  it('meters a hybrid answer and a hybrid fallback with exactly 1 cost-guard call each', async () => {
    for (const retrieval of [{}, { vectorOnly: true as const }]) {
      let authorizations = 0;
      const costGuard: CostGuard = { async authorizeAnswer() { authorizations += 1; return ok({ decision: 'allowed' }); } };
      const generation = new FakeAnswerGeneration({ ...FakeAnswerGeneration.defaultDraft(), retrieval });
      const res = await ask(new Router(deps({ generation, costGuard })), 'What is IDN-412?');
      expect(res.status, JSON.stringify(retrieval)).toBe(200);
      expect(authorizations, JSON.stringify(retrieval)).toBe(1);
    }
  });

  // A Spend stop block surfaces as cost/spend-stop (not cost/over-cap), so the audit log
  // records the right cause.
  it('maps a Spend stop block to cost/spend-stop', async () => {
    const res = await ask(new Router(deps({ costGuard: new FakeCostGuard(2000, true) })), 'how does billing work end to end?');
    expect(res.status).toBe(429);
    expect(kindOf(res)).toBe('cost/spend-stop');
  });

  // An admission result can be ambiguous at the network boundary. Do not try retrieval after a
  // typed CostGuard failure: the transaction might have committed and blind work would be unpaid.
  it('does not start retrieval after an ambiguous cost-guard failure', async () => {
    let retrievalCalls = 0;
    const unavailable: CostGuard = {
      async authorizeAnswer() {
        return err({ kind: 'cost/backend-unavailable', message: 'admission outcome unknown' });
      },
    };
    const generation: AnswerGeneration = {
      async generate() {
        retrievalCalls += 1;
        return new FakeAnswerGeneration().generate({ text: 'unused' }, []);
      },
    };
    const res = await ask(new Router(deps({ costGuard: unavailable, generation })), 'how does billing work end to end?');
    expect(kindOf(res)).toBe('cost/backend-unavailable');
    expect(retrievalCalls).toBe(0);
  });
});

// Continuing a conversation. The Router opens the Conversation of the caller's session id, hands its
// history to generation, and records the turn after the Answer policy; the session comes back in the
// answer and in the audit record; every turn still ends in the Answer policy and takes one cost-guard unit.
describe('Answer path - conversations', () => {
  // `shasum -a 256` of the 2 ids: the audit record keeps this, never the id itself.
  const SESS_1_SHA256 = 'abe633f3a47a2758174eabe9160daf36c4b1a33e8642ebf96e8f91c3fcbd5f9c';
  const SESS_NEW_SHA256 = 'c111347658f47333fa9b28e2c22916796238909b8459d9e198179b4e1950d904';
  const HISTORY: RecordedTurn[] = [{ turnNumber: 1, question: 'how do I deploy?', answer: 'With the pipeline.', createdAt: '2026-11-26T10:00:00Z' }];

  // A generation engine that records the history it was given and returns `draft` (non-empty text by default).
  function recordingEngine(draft: Draft = FakeAnswerGeneration.defaultDraft()) {
    const histories: (readonly Turn[])[] = [];
    const generation: AnswerGeneration = {
      async generate(_question, history) {
        histories.push(history);
        return ok(draft);
      },
    };
    return { generation, histories };
  }

  function withConversation(turns: Record<string, readonly RecordedTurn[]> = { 'sess-1': HISTORY }, fail: { recent?: boolean; save?: boolean } = {}, newId = 'sess-new') {
    const store = new FakeConversationStore(turns, fail);
    return { store, conversation: new Conversation(store, () => newId) };
  }

  function askIn(router: Router, audit: FakeAuditLog, text: string, sessionId?: string): Promise<QueryResponse> {
    return handleQuery(router, audit, { text }, sessionId ? { sessionId } : {});
  }

  it('continues the caller session: generation gets its history, and the answer returns the session', async () => {
    const { generation, histories } = recordingEngine();
    const { conversation, store } = withConversation();
    const audit = new FakeAuditLog();
    const res = await askIn(new Router(deps({ generation, conversation })), audit, 'and for production?', 'sess-1');

    expect(histories).toEqual([HISTORY]);
    expect(res.status).toBe(200);
    expect('sessionId' in res.body && res.body.sessionId).toBe('sess-1');
    expect(audit.events[0]).toMatchObject({ sessionHash: SESS_1_SHA256, sessionRestarted: false });
    expect(store.saved[0]!.turns.at(-1)).toMatchObject({ turnNumber: 2, question: 'and for production?', answer: FakeAnswerGeneration.defaultDraft().text });
  });

  it('records a restarted session in the audit record only', async () => {
    const { generation } = recordingEngine();
    const audit = new FakeAuditLog();
    const res = await askIn(new Router(deps({ generation, conversation: withConversation().conversation })), audit, 'and for production?', 'sess-expired');

    expect('sessionId' in res.body && res.body.sessionId).toBe('sess-new');
    expect(res.body).not.toHaveProperty('sessionRestarted');
    expect(audit.events[0]).toMatchObject({ sessionHash: SESS_NEW_SHA256, sessionRestarted: true });
  });

  it('a refused follow-up still returns its session, and grounding saw the follow-up as typed', async () => {
    const { generation } = recordingEngine();
    const checked: string[] = [];
    const grounding = {
      async check(question: string) {
        checked.push(question);
        return ok({ grounded: false, steps: [] });
      },
    };
    const router = new Router(deps({ generation, answerPolicy: new AnswerPolicy(grounding), conversation: withConversation().conversation }));
    const res = await askIn(router, new FakeAuditLog(), 'and the other one?', 'sess-1');

    expect('refused' in res.body && res.body.refused).toBe(true);
    expect('sessionId' in res.body && res.body.sessionId).toBe('sess-1');
    expect(checked).toEqual(['and the other one?']);
  });

  // The bug fix (D-49): the store keeps only text the Answer policy let through.
  it('a draft that grounding refuses is stored with an empty answer', async () => {
    const { generation } = recordingEngine();
    const { conversation, store } = withConversation();
    const router = new Router(deps({ generation, conversation, answerPolicy: new AnswerPolicy(new FakeGrounding(false)) }));
    const out = await router.run({ text: 'and for production?', sessionId: 'sess-1' });

    expect(out.result.ok && out.result.value.refused).toBe(true);
    expect(store.saved).toEqual([{ sessionId: 'sess-1', turns: [...HISTORY, { turnNumber: 2, question: 'and for production?', answer: '', createdAt: expect.any(String) }] }]);
  });

  it('a non-answer refusal is stored with an empty answer the same way', async () => {
    const { generation } = recordingEngine();
    const { conversation, store } = withConversation();
    const answerPolicy = new AnswerPolicy(new FakeGrounding(true), new FakeNonAnswerCheck(false));
    const out = await new Router(deps({ generation, conversation, answerPolicy })).run({ text: 'and for production?', sessionId: 'sess-1' });

    expect(out.result.ok && out.result.value.refused).toBe(true);
    expect(store.saved[0]!.turns.at(-1)).toMatchObject({ turnNumber: 2, answer: '' });
  });

  it('the next follow-up after a refused turn gets a history without the refused text', async () => {
    const { generation, histories } = recordingEngine();
    const { conversation } = withConversation();
    let grounded = false;
    const grounding = { async check() { return ok({ grounded, steps: [] }); } };
    const router = new Router(deps({ generation, conversation, answerPolicy: new AnswerPolicy(grounding) }));

    await router.run({ text: 'and for production?', sessionId: 'sess-1' });
    grounded = true;
    await router.run({ text: 'and for staging?', sessionId: 'sess-1' });

    expect(histories[1]).toEqual(HISTORY);
    expect(JSON.stringify(histories[1])).not.toContain(FakeAnswerGeneration.defaultDraft().text);
  });

  it('a failed save still answers and sets sessionSaveFailed on the audit record only', async () => {
    const { generation } = recordingEngine();
    const audit = new FakeAuditLog();
    const res = await askIn(new Router(deps({ generation, conversation: withConversation({ 'sess-1': HISTORY }, { save: true }).conversation })), audit, 'q', 'sess-1');

    expect(res.status).toBe(200);
    expect('refused' in res.body && res.body.refused).toBe(false);
    expect(audit.events[0]).toMatchObject({ outcome: 'answered', sessionSaveFailed: true });
    expect(JSON.stringify(res.body)).not.toContain('sessionSaveFailed');
  });

  it('a failed read starts a new session and its step reaches the refusal audit record', async () => {
    const empty: Draft = { text: '', evidence: { passages: [], citations: [], steps: [{ step: 0, type: 'no-evidence' }] }, retrievedSources: [] };
    const { generation } = recordingEngine(empty);
    const audit = new FakeAuditLog();
    const res = await askIn(new Router(deps({ generation, conversation: withConversation({}, { recent: true }).conversation })), audit, 'q', 'sess-1');

    expect('sessionId' in res.body && res.body.sessionId).toBe('sess-new');
    expect(audit.events[0]).toMatchObject({ sessionRestarted: true, steps: [{ step: 0, type: 'session-read-failed' }, { step: 1, type: 'no-evidence' }] });
  });

  it('a generation error saves no turn and returns no session', async () => {
    const generation: AnswerGeneration = { async generate() { return err({ kind: 'retrieval/backend-unavailable', message: 'down' }); } };
    const { conversation, store } = withConversation();
    const out = await new Router(deps({ generation, conversation })).run({ text: 'q', sessionId: 'sess-1' });

    expect(out.result.ok).toBe(false);
    expect(out.session).toBeUndefined();
    expect(store.saved).toEqual([]);
  });

  it('a turn whose deadline passed is not saved: the caller already got the timeout', async () => {
    const controller = new AbortController();
    let finished!: () => void;
    const done = new Promise<void>((resolve) => { finished = resolve; });
    const generation: AnswerGeneration = {
      async generate() {
        controller.abort(); // the deadline passes while generation runs
        return ok(FakeAnswerGeneration.defaultDraft());
      },
    };
    const { conversation, store } = withConversation();
    const recording = { open: conversation.open.bind(conversation), record: async (...a: Parameters<Conversation['record']>) => { const r = await conversation.record(...a); finished(); return r; } };
    const router = new Router(deps({ generation, conversation: recording as unknown as Conversation }));
    const out = await router.run({ text: 'q', sessionId: 'sess-1' }, controller.signal);
    await Promise.race([done, new Promise((r) => setTimeout(r, 50))]);

    expect(out.result.ok ? undefined : out.result.error.kind).toBe('retrieval/timeout');
    expect(store.saved).toEqual([]);
  });

  it('a Router without a conversation hands generation no history and returns no sessionId', async () => {
    const { generation, histories } = recordingEngine();
    const audit = new FakeAuditLog();
    const res = await askIn(new Router(deps({ generation })), audit, 'and for production?', 'sess-1');

    expect(histories).toEqual([[]]);
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('sessionId');
    expect(audit.events[0]?.sessionHash).toBeUndefined();
  });

  it('an error before generation opens no conversation and returns no sessionId, so the caller keeps its own', async () => {
    const { generation, histories } = recordingEngine();
    const { conversation, store } = withConversation();
    const res = await askIn(new Router(deps({ generation, conversation, freshnessCheck: new FakeFreshnessCheck('paused') })), new FakeAuditLog(), 'q', 'sess-1');

    expect(res.status).toBe(503);
    expect(res.body).not.toHaveProperty('sessionId');
    expect(histories).toHaveLength(0);
    expect(store.reads).toEqual([]);
  });

  it('every turn of a conversation takes one cost-guard unit: the third turn on a cap of 2 is refused 429', async () => {
    const { generation } = recordingEngine();
    const router = new Router(deps({ generation, costGuard: new FakeCostGuard(2), conversation: withConversation().conversation }));
    const audit = new FakeAuditLog();

    expect((await askIn(router, audit, 'first question')).status).toBe(200);
    expect((await askIn(router, audit, 'a follow-up', 'sess-1')).status).toBe(200);
    expect((await askIn(router, audit, 'another follow-up', 'sess-1')).status).toBe(429);
  });
});

// In mode `secret-header` the session is bound to the signed-in user. The
// edge passes a SessionBinding: the caller (`x-rag-user`, set by the trusted Backstage plugin) and
// the shared secret. The caller then gets a signed session token, not Bedrock's raw id, and a token
// signed for someone else starts a new session instead of continuing theirs.
describe('Answer path - a session bound to its owner', () => {
  const SECRET = 'shared-secret-value';
  const alice: SessionBinding = { owner: 'hash-of-alice', secret: SECRET };
  const bob: SessionBinding = { owner: 'hash-of-bob', secret: SECRET };

  // Generation records the session id it was asked in; the Conversation mints the id 'sess-1'.
  function engine() {
    const asked: (string | undefined)[] = [];
    const generation: AnswerGeneration = {
      async generate(question) {
        asked.push(question.sessionId);
        return ok(FakeAnswerGeneration.defaultDraft());
      },
    };
    return { generation, asked, conversation: new Conversation(new FakeConversationStore(), () => 'sess-1') };
  }

  async function turn(router: Router, audit: FakeAuditLog, binding: SessionBinding, sessionId?: string) {
    const res = await handleQuery(router, audit, { text: 'q' }, { ...(sessionId ? { sessionId } : {}), binding });
    return 'sessionId' in res.body ? res.body.sessionId : undefined;
  }

  it('the owner gets a signed token, not the raw id, and the token continues the same Bedrock session', async () => {
    const { generation, asked, conversation } = engine();
    const router = new Router(deps({ generation, conversation }));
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
    const { generation, asked, conversation } = engine();
    const router = new Router(deps({ generation, conversation }));
    const audit = new FakeAuditLog();
    const alicesToken = await turn(router, audit, alice);

    const res = await handleQuery(router, audit, { text: 'q' }, { ...(alicesToken ? { sessionId: alicesToken } : {}), binding: bob });
    expect(res.status).toBe(200);
    expect(asked[1]).toBeUndefined();
    expect(audit.events[1]).toMatchObject({ sessionOwnerMismatch: true, sessionRestarted: true });
    // Bob gets his own token for the new session, which is not Alice's.
    expect('sessionId' in res.body && res.body.sessionId).not.toBe(alicesToken);
  });

  it("the raw Bedrock id, for example copied from an old record, does not continue anyone's session", async () => {
    const { generation, asked, conversation } = engine();
    const audit = new FakeAuditLog();
    await turn(new Router(deps({ generation, conversation })), audit, alice, 'sess-1');
    expect(asked).toEqual([undefined]);
    expect(audit.events[0]).toMatchObject({ sessionOwnerMismatch: true, sessionRestarted: true });
  });

  it('a token signed with another secret (a replaced shared secret) starts a new session', async () => {
    const { generation, asked, conversation } = engine();
    const router = new Router(deps({ generation, conversation }));
    const oldToken = await turn(router, new FakeAuditLog(), { owner: alice.owner, secret: 'old-secret' });
    await turn(router, new FakeAuditLog(), alice, oldToken);
    expect(asked).toEqual([undefined, undefined]);
  });

  it('the audit record keeps neither the raw id nor the token, only the SHA-256 of the id', async () => {
    const { generation, conversation } = engine();
    const audit = new FakeAuditLog();
    const token = await turn(new Router(deps({ generation, conversation })), audit, alice);
    const record = JSON.stringify(audit.events[0]);
    expect(record).not.toContain('sess-1');
    expect(record).not.toContain(String(token));
    expect(audit.events[0]?.sessionHash).toBe('abe633f3a47a2758174eabe9160daf36c4b1a33e8642ebf96e8f91c3fcbd5f9c');
  });
});
