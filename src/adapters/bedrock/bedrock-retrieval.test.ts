// BedrockRetrieval tests: exercise the production adapter against a MOCK client so the SDK
// mapping + error handling are proven with ZERO live AWS calls (ADR-0013). Live integration
// against a real KB is a separate, console-gated DoD item and is intentionally not here.
import { describe, it, expect } from 'vitest';
import { BedrockRetrieval, type RuntimeClient } from './bedrock-retrieval.js';

// Records sent commands and returns a scripted response, so tests can both assert the REQUEST
// shape (invariants #5/#7) and drive the RESPONSE mapping.
function mockClient(handler: (input: any) => unknown): RuntimeClient & { inputs: any[] } {
  const inputs: any[] = [];
  return {
    inputs,
    async send(command: any) {
      inputs.push(command.input);
      return handler(command.input);
    },
  };
}

// Builds an async event stream for AgenticRetrieveStream from plain event objects.
async function* streamOf(...events: any[]): AsyncIterable<any> {
  for (const e of events) yield e;
}

const KB = 'kb-123';

describe('BedrockRetrieval (mock client, no AWS calls)', () => {
  // simple mode maps Retrieve results to passages + one pointer citation each (C1).
  it('maps Retrieve results to evidence in simple mode', async () => {
    const client = mockClient(() => ({
      retrievalResults: [
        { content: { text: 'Logs are kept 90 days.' }, location: { s3Location: { uri: 's3://docs/logging.md' } } },
        { content: { text: 'Then archived a year.' } },
      ],
    }));
    const adapter = new BedrockRetrieval(client, { knowledgeBaseId: KB });
    const res = await adapter.retrieve({ text: 'log retention?' }, 'simple');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.passages.map((p) => p.text)).toEqual(['Logs are kept 90 days.', 'Then archived a year.']);
      expect(res.value.passages[0].sourceUri).toBe('s3://docs/logging.md');
      expect(res.value.citations.map((c) => c.passageRef)).toEqual([0, 1]);
      expect(res.value.generatedAnswer).toBeUndefined(); // simple path returns no synthesised answer
    }
  });

  // agentic mode collects the synthesised answer + citations (references -> passageRef) + trace.
  it('maps the AgenticRetrieveStream event stream to evidence in agentic mode', async () => {
    const client = mockClient(() => ({
      stream: streamOf(
        { traceEvent: { attributes: { step: 'Retrieval' } } },
        { responseEvent: { text: 'Payments ' } },
        { responseEvent: { text: 'timeout.' } },
        {
          result: {
            results: [{ content: { text: 'payments-db owns PAY-5002' }, sourceRetriever: { identifier: 'kb' } }],
            generatedResponse: {
              answer: 'PAY-5002 points at payments-db.',
              citations: [{ startIndex: 0, endIndex: 7, references: [{ resultIndex: 0 }] }],
            },
          },
        },
      ),
    }));
    const adapter = new BedrockRetrieval(client, { knowledgeBaseId: KB });
    const res = await adapter.retrieve({ text: 'what is PAY-5002?' }, 'answer');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.generatedAnswer).toBe('PAY-5002 points at payments-db.');
      expect(res.value.passages[0].text).toBe('payments-db owns PAY-5002');
      expect(res.value.citations[0].passageRef).toBe(0); // references[].resultIndex -> passageRef
      expect(res.value.trace?.length).toBe(1);
    }
  });

  // C1: agentic passages must carry the document source from result metadata (_source_uri /
  // _document_title - the managed-KB metadata keys confirmed live), so agentic citations are
  // verifiable at the boundary, not snippet-only.
  it('extracts sourceUri + title from agentic result metadata (C1)', async () => {
    const client = mockClient(() => ({
      stream: streamOf({
        result: {
          results: [
            {
              content: { text: 'auth-service issues JWTs' },
              metadata: { _source_uri: 'https://b.s3/gitlab/x/auth-service.md', _document_title: 'auth-service.md', _chunk_id: 'c1' },
              sourceRetriever: { identifier: 'kb' },
            },
          ],
          generatedResponse: { answer: 'auth-service issues JWTs', citations: [{ startIndex: 0, endIndex: 4, references: [{ resultIndex: 0 }] }] },
        },
      }),
    }));
    const res = await new BedrockRetrieval(client, { knowledgeBaseId: KB }).retrieve({ text: 'auth?' }, 'answer');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.passages[0].sourceUri).toBe('https://b.s3/gitlab/x/auth-service.md');
      expect(res.value.passages[0].title).toBe('auth-service.md');
    }
  });

  // Invariants #5 + #7: every agentic request carries a bounded maxAgentIteration and defaults
  // to foundationModelType=MANAGED with no model config.
  it('always sets a bounded maxAgentIteration and defaults to MANAGED (#5/#7)', async () => {
    const client = mockClient(() => ({ stream: streamOf({ result: { results: [] } }) }));
    const adapter = new BedrockRetrieval(client, { knowledgeBaseId: KB });
    await adapter.retrieve({ text: 'q' }, 'answer');
    const cfg = client.inputs[0].agenticRetrieveConfiguration;
    expect(cfg.maxAgentIteration).toBe(2);
    expect(cfg.foundationModelType).toBe('MANAGED');
    expect(cfg.foundationModelConfiguration).toBeUndefined();
    expect(client.inputs[0].generateResponse).toBe(true);
  });

  // Invariant #6 (refined live 2026-06-23): the in-call guardrail is attached ONLY on CUSTOM.
  // AgenticRetrieveStream rejects an in-call guardrail on MANAGED ("Guardrail is only supported when
  // foundationModelType is CUSTOM"); on MANAGED, grounding is enforced post-retrieval by AnswerPolicy.
  it('attaches the in-call guardrail only on CUSTOM, never on MANAGED', async () => {
    const stream = () => ({ stream: streamOf({ result: { results: [{ content: { text: 'p' } }], generatedResponse: { answer: 'a' } } }) });
    // MANAGED (default) + guardrail → NO in-call policyConfiguration (would be rejected live).
    const managed = mockClient(stream);
    await new BedrockRetrieval(managed, { knowledgeBaseId: KB, guardrail: { guardrailId: 'gr-1', guardrailVersion: 'DRAFT' } }).retrieve({ text: 'q' }, 'answer');
    expect(managed.inputs[0].policyConfiguration).toBeUndefined();

    // CUSTOM + guardrail → in-call policyConfiguration IS set (allowed on CUSTOM).
    const custom = mockClient(stream);
    await new BedrockRetrieval(custom, {
      knowledgeBaseId: KB,
      guardrail: { guardrailId: 'gr-1', guardrailVersion: 'DRAFT' },
      foundationModel: { type: 'CUSTOM', modelArn: 'arn:aws:bedrock:eu-west-1::inference-profile/eu.x' },
    }).retrieve({ text: 'q' }, 'answer');
    expect(custom.inputs[0].policyConfiguration.bedrockGuardrailConfiguration).toEqual({ guardrailId: 'gr-1', guardrailVersion: 'DRAFT' });

    // No guardrail → no policy regardless.
    const noGuard = mockClient(stream);
    await new BedrockRetrieval(noGuard, { knowledgeBaseId: KB }).retrieve({ text: 'q' }, 'answer');
    expect(noGuard.inputs[0].policyConfiguration).toBeUndefined();
  });

  // CUSTOM pins the modelArn through the verified nested shape (#7).
  it('passes a CUSTOM modelArn through the nested foundationModelConfiguration', async () => {
    const client = mockClient(() => ({ stream: streamOf({ result: { results: [] } }) }));
    const arn = 'arn:aws:bedrock:eu-west-1::inference-profile/eu.anthropic.claude-haiku';
    const adapter = new BedrockRetrieval(client, {
      knowledgeBaseId: KB,
      foundationModel: { type: 'CUSTOM', modelArn: arn },
      maxAgentIteration: 3,
    });
    await adapter.retrieve({ text: 'q' }, 'answer');
    const cfg = client.inputs[0].agenticRetrieveConfiguration;
    expect(cfg.foundationModelType).toBe('CUSTOM');
    expect(cfg.maxAgentIteration).toBe(3);
    expect(cfg.foundationModelConfiguration.bedrockFoundationModelConfiguration.modelConfiguration.modelArn).toBe(arn);
  });

  // Error mapping (invariant #4): no throwing across the boundary; each SDK failure becomes a
  // typed RetrievalError, and invalid-query is distinguished from transient failures (Findings 2/3).
  it('maps SDK exceptions to typed RetrievalErrors without throwing', async () => {
    const cases: Array<[unknown, string]> = [
      [Object.assign(new Error('bad'), { name: 'ValidationException' }), 'retrieval/invalid-query'],
      [Object.assign(new Error('slow'), { name: 'TimeoutError' }), 'retrieval/timeout'],
      [Object.assign(new Error('boom'), { name: 'ThrottlingException' }), 'retrieval/backend-unavailable'],
    ];
    for (const [thrown, expectedKind] of cases) {
      const client: RuntimeClient = {
        async send() {
          throw thrown;
        },
      };
      const adapter = new BedrockRetrieval(client, { knowledgeBaseId: KB });
      const res = await adapter.retrieve({ text: 'q' }, 'simple');
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.kind).toBe(expectedKind);
    }
  });

  // ServiceQuotaExceeded is PERMANENT (persistent under load) → retrieval/permanent so the exact
  // tier surfaces it instead of fail-softing over it (Codex full review).
  it('maps ServiceQuotaExceededException to retrieval/permanent', async () => {
    const client: RuntimeClient = {
      async send() {
        throw Object.assign(new Error('quota'), { name: 'ServiceQuotaExceededException' });
      },
    };
    const res = await new BedrockRetrieval(client, { knowledgeBaseId: KB }).retrieve({ text: 'q' }, 'simple');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('retrieval/permanent');
  });

  // CHANGED 2026-09-24 ([[D-37]]). This previously asserted `retrieval/backend-unavailable`, i.e.
  // a 502. That is not a weakening - the assertion is strictly stronger now (it pins the trace
  // event and the dropped answer as well as the outcome), and the behaviour it pinned was the
  // defect: this engine reported "the service is broken" for a response the service had handled
  // correctly, and disagreed with `S3VectorsRetrieval` on the identical upstream condition.
  // See the contract note on `RetrievalPort` and the parity suite in retrieval-contract.test.ts.
  it('answer with zero supporting passages → refusal-eligible empty evidence, not a 502', async () => {
    const client = mockClient(() => ({
      stream: streamOf({ result: { results: [], generatedResponse: { answer: 'ungrounded claim' } } }),
    }));
    const res = await new BedrockRetrieval(client, { knowledgeBaseId: KB }).retrieve({ text: 'q' }, 'answer');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.passages).toEqual([]);
    // Dropping the answer is what routes this to AnswerPolicy's refusal: synthesise() yields ''.
    expect(res.value.generatedAnswer).toBeUndefined();
    expect(res.value.trace?.some((t) => t.type === 'rag-no-references')).toBe(true);
  });

  // An exception delivered INSIDE the stream union (not thrown) is still surfaced as an error.
  it('surfaces an exception member carried inside the agentic stream', async () => {
    const client = mockClient(() => ({
      stream: streamOf({ validationException: { name: 'ValidationException', message: 'bad messages[]' } }),
    }));
    const adapter = new BedrockRetrieval(client, { knowledgeBaseId: KB });
    const res = await adapter.retrieve({ text: 'q' }, 'answer');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('retrieval/invalid-query');
  });

  // AccessDenied / ResourceNotFound are permanent config/permission failures → retrieval/permanent
  // (so the Router surfaces them instead of degrading) - Codex M9.
  it('maps AccessDenied / ResourceNotFound to retrieval/permanent', async () => {
    for (const name of ['AccessDeniedException', 'ResourceNotFoundException']) {
      const client: RuntimeClient = {
        async send() {
          throw Object.assign(new Error(name), { name });
        },
      };
      const res = await new BedrockRetrieval(client, { knowledgeBaseId: KB }).retrieve({ text: 'q' }, 'simple');
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.kind).toBe('retrieval/permanent');
    }
  });

  // Invariant #4: an out-of-range maxAgentIteration must become a Result, never throw across the port.
  it('returns an error (does not throw) for an out-of-range maxAgentIteration', async () => {
    const client = mockClient(() => ({ stream: streamOf({ result: { results: [] } }) }));
    const adapter = new BedrockRetrieval(client, { knowledgeBaseId: KB, maxAgentIteration: 99 });
    const res = await adapter.retrieve({ text: 'q' }, 'answer');
    expect(res.ok).toBe(false); // mapped, not thrown
  });

  // C1: a citation whose resultIndex is missing or out of range is DROPPED, never coerced to 0;
  // a citation with multiple valid references yields one Citation per reference (provenance).
  it('drops invalid citation references and keeps one citation per valid reference', async () => {
    const client = mockClient(() => ({
      stream: streamOf({
        result: {
          results: [{ content: { text: 'p0' } }, { content: { text: 'p1' } }],
          generatedResponse: {
            answer: 'a',
            citations: [
              { startIndex: 0, endIndex: 1, references: [{ resultIndex: 0 }, { resultIndex: 1 }] }, // both valid
              { startIndex: 1, endIndex: 2, references: [{ resultIndex: 5 }] }, // out of range -> dropped
              { startIndex: 2, endIndex: 3, references: [{}] }, // missing resultIndex -> dropped
            ],
          },
        },
      }),
    }));
    const res = await new BedrockRetrieval(client, { knowledgeBaseId: KB }).retrieve({ text: 'q' }, 'answer');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.citations.map((c) => c.passageRef)).toEqual([0, 1]); // only the two valid refs
      expect(res.value.citations.every((c) => c.passageRef < res.value.passages.length)).toBe(true);
    }
  });

  // H5: multiple result events accumulate; citation resultIndex is offset per event so passages
  // and citations stay in sync across pages.
  it('accumulates passages and offsets citations across multiple result events', async () => {
    const client = mockClient(() => ({
      stream: streamOf(
        { result: { results: [{ content: { text: 'a0' } }] } },
        {
          result: {
            results: [{ content: { text: 'b0' } }],
            generatedResponse: { answer: 'final', citations: [{ startIndex: 0, endIndex: 1, references: [{ resultIndex: 0 }] }] },
          },
        },
      ),
    }));
    const res = await new BedrockRetrieval(client, { knowledgeBaseId: KB }).retrieve({ text: 'q' }, 'answer');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.passages.map((p) => p.text)).toEqual(['a0', 'b0']);
      // citation came from the 2nd event (offset 1) referencing its local resultIndex 0 -> passageRef 1
      expect(res.value.citations[0].passageRef).toBe(1);
    }
  });

  // M6: a missing stream or a stream with no result event is a malformed response, surfaced as a
  // backend failure - not a silent empty-but-ok evidence.
  it('treats a missing stream and a result-less stream as backend failures', async () => {
    const noStream = await new BedrockRetrieval(mockClient(() => ({})), { knowledgeBaseId: KB }).retrieve(
      { text: 'q' },
      'answer',
    );
    expect(noStream.ok).toBe(false);
    if (!noStream.ok) expect(noStream.error.kind).toBe('retrieval/backend-unavailable');

    const noResult = await new BedrockRetrieval(
      mockClient(() => ({ stream: streamOf({ responseEvent: { text: 'chunk' } }) })),
      { knowledgeBaseId: KB },
    ).retrieve({ text: 'q' }, 'answer');
    expect(noResult.ok).toBe(false);
    if (!noResult.ok) expect(noResult.error.kind).toBe('retrieval/backend-unavailable');
  });
});
