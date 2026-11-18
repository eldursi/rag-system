// Unit tests for S3VectorsRetrieval - injected mock client, ZERO live AWS calls. Covers the D3
// mode mapping (simple=Retrieve / agentic=RetrieveAndGenerate), citation extraction
// (location-first with metadata fallback), the two refusal-eligible empty-evidence cases (D5),
// and the shared error mapping.
import { describe, it, expect } from 'vitest';
import { RetrieveCommand, RetrieveAndGenerateCommand } from '@aws-sdk/client-bedrock-agent-runtime';
import { S3VectorsRetrieval, resolveGenerationPromptTemplate } from './s3-vectors-retrieval.js';

const CONFIG = {
  knowledgeBaseId: 'kb-s3v',
  modelArn: 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.test-model',
} as const;

function clientReturning(response: unknown, sent: unknown[] = []) {
  return {
    sent,
    async send(command: unknown): Promise<unknown> {
      sent.push(command);
      if (response instanceof Error) throw response;
      return response;
    },
  };
}

function namedError(name: string): Error {
  const e = new Error(`${name} boom`);
  e.name = name;
  return e;
}

describe('S3VectorsRetrieval - simple mode (plain Retrieve, D3)', () => {
  it('sends RetrieveCommand with the configured numberOfResults and maps passages', async () => {
    const sent: unknown[] = [];
    const adapter = new S3VectorsRetrieval(
      clientReturning(
        {
          retrievalResults: [
            {
              content: { text: 'passage one' },
              location: { s3Location: { uri: 's3://corpus/doc1.md' } },
              metadata: { title: 'Doc One' },
            },
          ],
        },
        sent,
      ),
      { ...CONFIG, numberOfResults: 30 },
    );
    const result = await adapter.retrieve({ text: 'q' }, 'simple');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.passages).toEqual([
      { text: 'passage one', sourceUri: 's3://corpus/doc1.md', title: 'Doc One' },
    ]);
    expect(result.value.citations).toEqual([{ startIndex: 0, endIndex: 11, passageRef: 0 }]);
    expect(result.value.generatedAnswer).toBeUndefined(); // no generation on this lane - cost rule D3
    const cmd = sent[0] as RetrieveCommand;
    expect(cmd).toBeInstanceOf(RetrieveCommand);
    expect(cmd.input.retrievalConfiguration?.vectorSearchConfiguration?.numberOfResults).toBe(30);
  });

  it('falls back to sidecar metadata for sourceUri when location is absent', async () => {
    const adapter = new S3VectorsRetrieval(
      clientReturning({
        retrievalResults: [{ content: { text: 'p' }, metadata: { url: 'https://gitlab/doc' } }],
      }),
      CONFIG,
    );
    const result = await adapter.retrieve({ text: 'q' }, 'simple');
    expect(result.ok && result.value.passages[0]?.sourceUri).toBe('https://gitlab/doc');
  });
});

describe('S3VectorsRetrieval - agentic mode (RetrieveAndGenerate)', () => {
  const happyResponse = {
    sessionId: 's-1',
    output: { text: 'The deploy freeze starts Friday.' },
    citations: [
      {
        generatedResponsePart: { textResponsePart: { text: 'freeze', span: { start: 4, end: 16 } } },
        retrievedReferences: [
          {
            content: { text: 'Deploy freeze policy…' },
            location: { s3Location: { uri: 's3://corpus/policy.md' } },
            metadata: { title: 'Deploy Policy', url: 'https://gitlab/policy' },
          },
          {
            content: { text: 'Calendar entry…' },
            metadata: { 'x-amz-bedrock-kb-source-uri': 's3://corpus/cal.md' },
          },
        ],
      },
    ],
  };

  it('sends RetrieveAndGenerateCommand with model, top-k, and KNOWLEDGE_BASE type', async () => {
    const sent: unknown[] = [];
    const adapter = new S3VectorsRetrieval(clientReturning(happyResponse, sent), CONFIG);
    const result = await adapter.retrieve({ text: 'when is the freeze?' }, 'answer');
    expect(result.ok).toBe(true);
    const cmd = sent[0] as RetrieveAndGenerateCommand;
    expect(cmd).toBeInstanceOf(RetrieveAndGenerateCommand);
    const cfg = cmd.input.retrieveAndGenerateConfiguration;
    expect(cfg?.type).toBe('KNOWLEDGE_BASE');
    expect(cfg?.knowledgeBaseConfiguration?.knowledgeBaseId).toBe('kb-s3v');
    expect(cfg?.knowledgeBaseConfiguration?.modelArn).toBe(CONFIG.modelArn);
    expect(
      cfg?.knowledgeBaseConfiguration?.retrievalConfiguration?.vectorSearchConfiguration?.numberOfResults,
    ).toBe(12); // the default top-k
    expect(cfg?.knowledgeBaseConfiguration?.generationConfiguration).toBeUndefined(); // no prompt, no guardrail (D-49)
    // R2 default OFF: no query-decomposition orchestration unless enabled.
    expect(cfg?.knowledgeBaseConfiguration?.orchestrationConfiguration).toBeUndefined();
  });

  it('adds QUERY_DECOMPOSITION orchestration when queryDecomposition is enabled (R2)', async () => {
    const sent: unknown[] = [];
    const adapter = new S3VectorsRetrieval(clientReturning(happyResponse, sent), { ...CONFIG, queryDecomposition: true });
    await adapter.retrieve({ text: 'compound question' }, 'answer');
    const cmd = sent[0] as RetrieveAndGenerateCommand;
    expect(
      cmd.input.retrieveAndGenerateConfiguration?.knowledgeBaseConfiguration?.orchestrationConfiguration
        ?.queryTransformationConfiguration?.type,
    ).toBe('QUERY_DECOMPOSITION');
  });

  it('maps citations location-first with metadata fallback, preserving span offsets', async () => {
    const adapter = new S3VectorsRetrieval(clientReturning(happyResponse), CONFIG);
    const result = await adapter.retrieve({ text: 'q' }, 'answer');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.generatedAnswer).toBe('The deploy freeze starts Friday.');
    expect(result.value.passages).toEqual([
      { text: 'Deploy freeze policy…', sourceUri: 's3://corpus/policy.md', title: 'Deploy Policy' },
      { text: 'Calendar entry…', sourceUri: 's3://corpus/cal.md' },
    ]);
    expect(result.value.citations).toEqual([
      { startIndex: 4, endIndex: 16, passageRef: 0 },
      { startIndex: 4, endIndex: 16, passageRef: 1 },
    ]);
  });

  // D-49: contextual grounding runs once per answer, in the Answer policy (ApplyGuardrail). The
  // RetrieveAndGenerate request carries no guardrail: the config type no longer accepts one, and a
  // stray value is never forwarded. Ticket 15 adds a separate non-grounding guardrail later.
  it('sends no guardrail configuration on RetrieveAndGenerate (D-49)', async () => {
    const sent: unknown[] = [];
    const adapter = new S3VectorsRetrieval(clientReturning(happyResponse, sent), {
      ...CONFIG,
      generationPromptTemplate: 'Answer from $search_results$ for $query$',
      // @ts-expect-error - the adapter no longer takes an in-call guardrail (D-49)
      guardrail: { guardrailId: 'gr-1', guardrailVersion: '2' },
    });
    await adapter.retrieve({ text: 'q' }, 'answer');
    const cmd = sent[0] as RetrieveAndGenerateCommand;
    const gen = cmd.input.retrieveAndGenerateConfiguration?.knowledgeBaseConfiguration?.generationConfiguration;
    expect(gen?.promptTemplate?.textPromptTemplate).toBe('Answer from $search_results$ for $query$');
    expect(gen?.guardrailConfiguration).toBeUndefined();
    expect(JSON.stringify(cmd.input)).not.toContain('guardrail');
  });

  // D-57: temperature and max output tokens go through textInferenceConfig; top_p is never sent.
  it('sends temperature and maxTokens in textInferenceConfig, without topP (D-57)', async () => {
    const sent: unknown[] = [];
    const adapter = new S3VectorsRetrieval(clientReturning(happyResponse, sent), {
      ...CONFIG,
      generationTemperature: 0,
      generationMaxTokens: 800,
    });
    await adapter.retrieve({ text: 'q' }, 'answer');
    const cmd = sent[0] as RetrieveAndGenerateCommand;
    const gen = cmd.input.retrieveAndGenerateConfiguration?.knowledgeBaseConfiguration?.generationConfiguration;
    expect(gen).toEqual({ inferenceConfig: { textInferenceConfig: { temperature: 0, maxTokens: 800 } } });
  });

  it('sends no inferenceConfig when neither setting is configured', async () => {
    const sent: unknown[] = [];
    const adapter = new S3VectorsRetrieval(clientReturning(happyResponse, sent), CONFIG);
    await adapter.retrieve({ text: 'q' }, 'answer');
    const cmd = sent[0] as RetrieveAndGenerateCommand;
    expect(cmd.input.retrieveAndGenerateConfiguration?.knowledgeBaseConfiguration?.generationConfiguration?.inferenceConfig).toBeUndefined();
  });

  it('guardrail intervention → refusal-eligible EMPTY evidence with both layers logged (D5)', async () => {
    const adapter = new S3VectorsRetrieval(
      clientReturning({ sessionId: 's', output: { text: 'blocked' }, guardrailAction: 'INTERVENED' }),
      CONFIG,
    );
    const result = await adapter.retrieve({ text: 'q' }, 'answer');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.passages).toEqual([]);
    expect(result.value.generatedAnswer).toBeUndefined(); // never ship a blocked answer
    expect(result.value.trace?.[0]?.type).toBe('guardrail-intervened');
  });

  it('answer with zero references → refusal-eligible empty evidence, not an unsupported answer (C1/R1)', async () => {
    const adapter = new S3VectorsRetrieval(
      clientReturning({ sessionId: 's', output: { text: 'Sorry, I cannot help with that.' }, citations: [] }),
      CONFIG,
    );
    const result = await adapter.retrieve({ text: 'q' }, 'answer');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.passages).toEqual([]);
    expect(result.value.generatedAnswer).toBeUndefined();
    expect(result.value.trace?.[0]?.type).toBe('rag-no-references');
  });

  it('no output AND no citations → malformed response error, not a silent refusal', async () => {
    const adapter = new S3VectorsRetrieval(clientReturning({ sessionId: 's' }), CONFIG);
    const result = await adapter.retrieve({ text: 'q' }, 'answer');
    expect(!result.ok && result.error.kind).toBe('retrieval/backend-unavailable');
  });
});

describe('S3VectorsRetrieval - shared error mapping (invariant #4)', () => {
  const cases = [
    ['ValidationException', 'retrieval/invalid-query'],
    ['AccessDeniedException', 'retrieval/permanent'],
    ['ResourceNotFoundException', 'retrieval/permanent'],
    ['ServiceQuotaExceededException', 'retrieval/permanent'],
    ['TimeoutError', 'retrieval/timeout'],
    ['ThrottlingException', 'retrieval/backend-unavailable'],
  ] as const;
  for (const [name, kind] of cases) {
    it(`${name} → ${kind} on both modes`, async () => {
      const adapter = new S3VectorsRetrieval(clientReturning(namedError(name)), CONFIG);
      const agentic = await adapter.retrieve({ text: 'q' }, 'answer');
      const simple = await adapter.retrieve({ text: 'q' }, 'simple');
      expect(!agentic.ok && agentic.error.kind).toBe(kind);
      expect(!simple.ok && simple.error.kind).toBe(kind);
    });
  }
});

describe('S3VectorsRetrieval - deprecation suppression filter (slice 5)', () => {
  const RESPONSES = {
    retrieve: { retrievalResults: [] },
    generate: { output: { text: 'a' }, citations: [{ retrievedReferences: [{ content: { text: 'p' } }] }] },
  };

  // By default every indexed doc carries `deprecated`, so a notEquals filter keeps only live docs.
  it('adds a notEquals deprecated filter to both Retrieve and RetrieveAndGenerate by default', async () => {
    const sent: unknown[] = [];
    const adapter = new S3VectorsRetrieval(
      {
        async send(command: unknown): Promise<unknown> {
          sent.push(command);
          return command instanceof RetrieveCommand ? RESPONSES.retrieve : RESPONSES.generate;
        },
      },
      CONFIG,
    );
    await adapter.retrieve({ text: 'q' }, 'simple');
    await adapter.retrieve({ text: 'q' }, 'answer');
    const expected = { notEquals: { key: 'deprecated', value: true } };
    const retrieveCmd = sent[0] as RetrieveCommand;
    expect(retrieveCmd.input.retrievalConfiguration?.vectorSearchConfiguration?.filter).toEqual(expected);
    const ragCmd = sent[1] as RetrieveAndGenerateCommand;
    expect(
      ragCmd.input.retrieveAndGenerateConfiguration?.knowledgeBaseConfiguration?.retrievalConfiguration
        ?.vectorSearchConfiguration?.filter,
    ).toEqual(expected);
  });

  // The env toggle drops the filter (deploy-safe if the live S3 Vectors filter shape differs).
  it('omits the filter when suppressDeprecated is false', async () => {
    const sent: unknown[] = [];
    const adapter = new S3VectorsRetrieval(clientReturning(RESPONSES.retrieve, sent), {
      ...CONFIG,
      suppressDeprecated: false,
    });
    await adapter.retrieve({ text: 'q' }, 'simple');
    const cmd = sent[0] as RetrieveCommand;
    expect(cmd.input.retrievalConfiguration?.vectorSearchConfiguration?.filter).toBeUndefined();
    expect(cmd.input.retrievalConfiguration?.vectorSearchConfiguration?.numberOfResults).toBe(12);
  });
});

describe('S3VectorsRetrieval - chunk metadata + generation prompt (slice 6)', () => {
  // modified_at from the sidecar surfaces as passage.modifiedAt (simple path), tolerant of a
  // numeric string.
  it('surfaces modifiedAt from result metadata on the simple path', async () => {
    const adapter = new S3VectorsRetrieval(
      clientReturning({
        retrievalResults: [
          { content: { text: 'p' }, metadata: { title: 'T', modified_at: 1717200000 } },
          { content: { text: 'q' }, metadata: { modified_at: '1700000000' } },
        ],
      }),
      CONFIG,
    );
    const res = await adapter.retrieve({ text: 'q' }, 'simple');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.passages[0].modifiedAt).toBe(1717200000);
    expect(res.value.passages[1].modifiedAt).toBe(1700000000); // numeric string coerced
  });

  // modified_at also surfaces through the agentic (RetrieveAndGenerate) citation path.
  it('surfaces modifiedAt from citation references on the agentic path', async () => {
    const adapter = new S3VectorsRetrieval(
      clientReturning({
        output: { text: 'answer' },
        citations: [
          {
            generatedResponsePart: { textResponsePart: { span: { start: 0, end: 6 } } },
            retrievedReferences: [{ content: { text: 'p' }, metadata: { modified_at: 1717200000 } }],
          },
        ],
      }),
      CONFIG,
    );
    const res = await adapter.retrieve({ text: 'q' }, 'answer');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.passages[0].modifiedAt).toBe(1717200000);
  });

  // The generation prompt is sent under generationConfiguration.promptTemplate.
  it('sends the generation prompt template on RetrieveAndGenerate', async () => {
    const sent: unknown[] = [];
    const adapter = new S3VectorsRetrieval(clientReturning({ output: { text: 'a' }, citations: [] }, sent), {
      ...CONFIG,
      generationPromptTemplate: 'Answer from $search_results$ for $query$',
    });
    await adapter.retrieve({ text: 'q' }, 'answer');
    const cmd = sent[0] as RetrieveAndGenerateCommand;
    const gen = cmd.input.retrieveAndGenerateConfiguration?.knowledgeBaseConfiguration?.generationConfiguration;
    expect(gen?.promptTemplate?.textPromptTemplate).toBe('Answer from $search_results$ for $query$');
  });

  // With no prompt, generationConfiguration is omitted (Bedrock defaults).
  it('omits generationConfiguration when no prompt is set', async () => {
    const sent: unknown[] = [];
    const adapter = new S3VectorsRetrieval(clientReturning({ output: { text: 'a' }, citations: [] }, sent), CONFIG);
    await adapter.retrieve({ text: 'q' }, 'answer');
    const cmd = sent[0] as RetrieveAndGenerateCommand;
    expect(
      cmd.input.retrieveAndGenerateConfiguration?.knowledgeBaseConfiguration?.generationConfiguration,
    ).toBeUndefined();
  });
});

describe('resolveGenerationPromptTemplate (slice 6 override validation)', () => {
  it("defaults to Bedrock's own prompt (undefined) when unset or blank - a custom template breaks RetrieveAndGenerate citations (live finding 2026-07-28)", () => {
    expect(resolveGenerationPromptTemplate(undefined)).toBeUndefined();
    expect(resolveGenerationPromptTemplate('   ')).toBeUndefined();
  });
  it("reverts to Bedrock's default (undefined) for 'off', case/space-insensitive", () => {
    expect(resolveGenerationPromptTemplate('off')).toBeUndefined();
    expect(resolveGenerationPromptTemplate('  OFF  ')).toBeUndefined();
  });
  it('passes a valid custom template through unchanged', () => {
    const t = 'Use $search_results$ to answer $query$. $output_format_instructions$';
    expect(resolveGenerationPromptTemplate(t)).toBe(t);
  });
  it('throws on a custom template missing $search_results$ (fail fast, not a guaranteed 502)', () => {
    expect(() => resolveGenerationPromptTemplate('answer the $query$ please')).toThrow(/\$search_results\$/);
  });
  it('throws on a custom template missing $output_format_instructions$ (AWS requires it for Citations)', () => {
    expect(() => resolveGenerationPromptTemplate('use $search_results$ for $query$')).toThrow(/\$output_format_instructions\$/);
  });
});
