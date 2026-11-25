// Four guards whose failure does not point at its cause.
//
// Each was true when written and protected by nothing. They sit together because they share one
// property, not because they are the same kind of thing: when one is removed or weakened, the
// system keeps building, keeps deploying and keeps answering - and the symptom, if any, accuses
// something else.
//
//   enforceSSL    a bucket policy denying s3:* over plaintext HTTP. Remove it and nothing errors;
//                 the corpus is simply reachable unencrypted in transit.
//   reserved      the query Lambda's concurrency cap. Remove it and a burst multiplies Bedrock
//   concurrency   spend with no ceiling, while `QueryFnThrottlesAlarm` can never fire again -
//                 there is no cap left to hit.
//   grounding     contextual grounding blocks what scores BELOW the threshold, so 0 blocks
//   threshold     nothing while the guardrail still reports `action: BLOCK` and `enabled: true`.
//   retrieval     a top-k of 0 retrieves nothing, so every query refuses and the system reads as
//   breadth       broken rather than misconfigured - which is how D-23 presented, live.
//
// Each knob is asserted through the STACK, not only through its parser: a parser with its own
// suite still leaves the call site free to stop calling it.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../infra/retrieval-stack.js';
import { parseOptionalUnitInterval, parseOptionalPositiveInteger, parseGenerationTemperature, parseGenerationMaxTokens } from '../infra/config.js';

function templates() {
  const app = new App({ context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' } });
  const ingestion = buildIngestionStack(app, false);
  const retrieval = buildRetrievalStack(app, ingestion, false);
  return { ingestion: Template.fromStack(ingestion), retrieval: Template.fromStack(retrieval) };
}

describe('deployed-shape limits', () => {
  it('denies plaintext access to the corpus bucket (enforceSSL)', () => {
    templates().ingestion.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Effect: 'Deny',
            Action: 's3:*',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          }),
        ]),
      },
    });
  });

  it('caps query Lambda concurrency, so the throttles alarm has something to report', () => {
    const fns = templates().retrieval.findResources('AWS::Lambda::Function');
    const reserved = Object.values(fns)
      .map((f) => (f as { Properties?: { ReservedConcurrentExecutions?: number } }).Properties?.ReservedConcurrentExecutions)
      .filter((v): v is number => typeof v === 'number');

    // Asserted as "at least one bounded function", not as a specific id: the query Lambda is the
    // one that spends money per invocation, and pinning its logical id would break on any rename.
    expect(reserved.length, 'no Lambda in RagRetrievalStack bounds its concurrency').toBeGreaterThan(0);
    for (const v of reserved) expect(v).toBeGreaterThan(0);
  });

  // KB-3 (D-139, ADR-0019 amendment 2026-11-25) and D-141: the stage admits less than the 20 reserved
  // Lambda slots can hold. Rate = 20 slots / about 6 s per answer = 3 rps. Burst = half the slots,
  // because AWS applies the burst on a best-effort basis: in dev, 40 parallel requests passed a
  // burst of 20 and the Lambda throttled (D-139 live check).
  it('throttles the API stage at 3 rps with burst 10, below the 20 Lambda slots', () => {
    templates().retrieval.hasResourceProperties('AWS::ApiGateway::Stage', {
      StageName: 'prod',
      MethodSettings: Match.arrayWith([
        Match.objectLike({ HttpMethod: '*', ResourcePath: '/*', ThrottlingRateLimit: 3, ThrottlingBurstLimit: 10 }),
      ]),
    });
  });

  // D-141: a stage-throttle 429 carries a contract body, so the chat client shows a "busy" message
  // and not "Request failed with status 429" (unknown_error). D-143: its kind is `request/rate-limited`,
  // so the title is "Ask the docs is busy", not "Something went wrong".
  it('answers a stage-throttle 429 with a contract error body and Retry-After 5', () => {
    templates().retrieval.hasResourceProperties('AWS::ApiGateway::GatewayResponse', {
      ResponseType: 'THROTTLED',
      StatusCode: '429',
      ResponseParameters: Match.objectLike({ 'gatewayresponse.header.Retry-After': "'5'" }),
      ResponseTemplates: {
        'application/json': JSON.stringify({
          error: 'Ask the docs is busy. Try again in a few seconds.',
          kind: 'request/rate-limited',
        }),
      },
    });
  });
});

describe('a grounding threshold of zero is refused, not merely discouraged', () => {
  // RagRetrievalStack is the only stack that reads the knob since the legacy RagStack was deleted (D-109).
  it('refuses a disabling threshold through RagRetrievalStack, not just through the parser', () => {
    expect(() => {
      const app = new App({
        context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG', groundingThreshold: '0' },
      });
      buildRetrievalStack(app, buildIngestionStack(app, false), false);
    }).toThrow(/0, 1/);
  });

  it('still accepts the real range, including the provisional default and 1', () => {
    expect(parseOptionalUnitInterval(0.7)).toBe(0.7);
    expect(parseOptionalUnitInterval(1)).toBe(1);
    // Unset stays unset - the construct applies its own 0.7 default.
    expect(parseOptionalUnitInterval(undefined)).toBeUndefined();
  });

  it('still rejects the out-of-range values it always did', () => {
    for (const bad of [-0.1, 1.1, 'abc', NaN]) expect(() => parseOptionalUnitInterval(bad)).toThrow();
  });
});

describe('the retrieval breadth knob refuses values that would disable retrieval', () => {
  it('rejects 0, negatives and fractions at deploy time rather than at query time', () => {
    for (const bad of [0, -5, 3.7, '0']) {
      expect(() => parseOptionalPositiveInteger(bad, 'numberOfResults'), `${bad} should be refused`).toThrow(
        /positive integer/,
      );
    }
  });

  // The parser existing does not help if `retrieval-stack.ts` goes back to its inline ternary.
  it('refuses a disabling breadth through the stack, not just through the parser', () => {
    expect(() => {
      const app = new App({
        context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG', numberOfResults: '0' },
      });
      buildRetrievalStack(app, buildIngestionStack(app, false), false);
    }).toThrow(/positive integer/);
  });

  it('accepts real breadths and leaves unset alone, so the adapter default still applies', () => {
    expect(parseOptionalPositiveInteger(20, 'numberOfResults')).toBe(20);
    expect(parseOptionalPositiveInteger('12', 'numberOfResults')).toBe(12);
    expect(parseOptionalPositiveInteger(undefined, 'numberOfResults')).toBeUndefined();
    expect(parseOptionalPositiveInteger('', 'numberOfResults')).toBeUndefined();
  });
});

// The one lever the roadmap promises is actually connected to its switch.
//
// `queryDecomposition` is wired and deliberately off (ADR-0002: the eval gate justifies turning it
// on), and "turn on what is already built" is the first thing anyone would reach for once that gate
// exists. Renaming its context read leaves the whole suite green - it was the only one of the nine
// keys RagRetrievalStack reads that nothing checked.
//
// Failing SAFE is not the same as failing visibly: the read falls back to undefined, so the flag
// stays off, a production config saying `queryDecomposition=on` is silently ignored, and the guard
// that rejects a typo'd value never runs either. The switch would be flipped and nothing would
// happen.
describe('the query-decomposition switch is connected to the thing it switches', () => {
  const retrievalWith = (context: Record<string, string>): App =>
    new App({ context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG', ...context } });

  const queryFnEnv = (context: Record<string, string>): Record<string, unknown> => {
    const app = retrievalWith(context);
    const template = Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
    const fns = template.findResources('AWS::Lambda::Function', {
      Properties: { Environment: { Variables: Match.objectLike({ KNOWLEDGE_BASE_ID: Match.anyValue() }) } },
    });
    const found = Object.values(fns);
    expect(found.length, 'no query Lambda found - the retrieval stack changed shape').toBe(1);
    return (found[0] as { Properties: { Environment: { Variables: Record<string, unknown> } } })
      .Properties.Environment.Variables;
  };

  it('turns the flag on in the deployed Lambda when the context says on', () => {
    expect(queryFnEnv({ queryDecomposition: 'on' }).QUERY_DECOMPOSITION).toBe('on');
  });

  it('leaves it unset when nothing asks for it, so the default stays the code default', () => {
    expect(queryFnEnv({}).QUERY_DECOMPOSITION).toBeUndefined();
  });

  it('refuses a value that is neither on nor off rather than guessing', () => {
    // Without the context read this guard never runs, so a typo would deploy silently.
    const app = retrievalWith({ queryDecomposition: 'true' });
    expect(() => buildRetrievalStack(app, buildIngestionStack(app, false), false))
      .toThrow(/queryDecomposition/);
  });
});

// D-57: generation settings are CDK context written to the query Lambda; bad values fail at synth.
describe('generation settings context (D-57)', () => {
  const env = (context: Record<string, string>): Record<string, unknown> => {
    const app = new App({ context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG', ...context } });
    const template = Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
    const fns = Object.values(template.findResources('AWS::Lambda::Function', {
      Properties: { Environment: { Variables: Match.objectLike({ KNOWLEDGE_BASE_ID: Match.anyValue() }) } },
    })) as { Properties: { Environment: { Variables: Record<string, unknown> } } }[];
    return fns[0]!.Properties.Environment.Variables;
  };

  it('defaults to temperature 0.2 and 800 max tokens', () => {
    const v = env({});
    expect(v.GENERATION_TEMPERATURE).toBe('0.2');
    expect(v.GENERATION_MAX_TOKENS).toBe('800');
  });

  it('writes configured values, and accepts temperature 0 and 1', () => {
    expect(env({ generationTemperature: '0', generationMaxTokens: '64' })).toMatchObject({ GENERATION_TEMPERATURE: '0', GENERATION_MAX_TOKENS: '64' });
    expect(env({ generationTemperature: '1', generationMaxTokens: '4096' })).toMatchObject({ GENERATION_TEMPERATURE: '1', GENERATION_MAX_TOKENS: '4096' });
  });

  it('rejects out-of-range values with a clear message', () => {
    for (const bad of [-0.1, 1.1, 'abc', NaN]) expect(() => parseGenerationTemperature(bad)).toThrow(/generationTemperature/);
    for (const bad of [63, 4097, 1.5, 'abc']) expect(() => parseGenerationMaxTokens(bad)).toThrow(/generationMaxTokens/);
    expect(parseGenerationTemperature(undefined)).toBe(0.2);
    expect(parseGenerationMaxTokens(undefined)).toBe(800);
    const app = new App({ context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG', generationTemperature: '1.5' } });
    expect(() => buildRetrievalStack(app, buildIngestionStack(app, false), false)).toThrow(/generationTemperature/);
  });
});

// The ingestion stack fetches from the host it was configured with.
//
// `gitlabBaseUrl` defaults to **https://gitlab.com** when the context read returns nothing, so a
// deploy configured for a self-hosted instance would quietly point the export Lambda at the PUBLIC
// GitLab while carrying the destination's token. `confluenceBaseUrl` defaults to a placeholder
// atlassian.net host the same way. Renaming either read left
// the whole suite green: two of the keys RagIngestionStack reads were unchecked.
//
// The reviewed config validates these values (`deployment-config.ts` rejects an `example.invalid`
// GitLab URL), but validating a value is worthless if the validated value never reaches the Lambda.
// That is the same split this file's other cases are about: the config asserts what it EMITS,
// nothing asserted what the deployed stack RECEIVES.
describe('the ingestion stack fetches from the host it was told to', () => {
  const ingestionEnv = (context: Record<string, string>): Record<string, unknown>[] => {
    const app = new App({ context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG', ...context } });
    const template = Template.fromStack(buildIngestionStack(app, false));
    const fns = template.findResources('AWS::Lambda::Function');
    const envs = Object.values(fns).map((r) =>
      (r as { Properties?: { Environment?: { Variables?: Record<string, unknown> } } })
        .Properties?.Environment?.Variables ?? {});
    expect(envs.length, 'no Lambdas in the ingestion stack - it changed shape').toBeGreaterThan(0);
    return envs;
  };

  const valueOf = (envs: Record<string, unknown>[], key: string): unknown =>
    envs.map((e) => e[key]).find((v) => v !== undefined);

  it('sends the configured GitLab host, never the public gitlab.com default', () => {
    const envs = ingestionEnv({ gitlabBaseUrl: 'https://gitlab.internal.example.com' });
    expect(valueOf(envs, 'GITLAB_BASE_URL')).toBe('https://gitlab.internal.example.com');
    expect(
      JSON.stringify(envs),
      'the public GitLab reached a Lambda that was configured for a self-hosted host',
    ).not.toContain('https://gitlab.com');
  });

  it('sends the configured Confluence host, not the placeholder tenant', () => {
    const envs = ingestionEnv({ confluenceBaseUrl: 'https://real.atlassian.net' });
    expect(valueOf(envs, 'CONFLUENCE_BASE_URL')).toBe('https://real.atlassian.net');
  });
});

// The corpus bucket's declared protections are asserted on the stack that deploys it.
//
// `wiring.fitness.test.ts` checked "a private, encrypted corpus bucket" - against `RagStack`. But the
// bucket was built TWICE, independently: `app.ts` for the legacy stack and `ingestion-stack.ts` for
// the production one, each with its own props. So that test could not cover the production bucket, and
// deleting both `encryption` and `blockPublicAccess` from it left all 44 tests across the four most
// plausibly-relevant files green. Only `enforceSSL` was covered (above).
// (D-109: the legacy stack is deleted and `wiring.fitness.test.ts` now builds the ingestion stack,
// but this file keeps its own per-property assertions.)
//
// Proportionate about the risk: S3 has blocked public access and encrypted new objects by default
// since 2023, so losing these props would not actually publish the corpus or store it in plaintext.
// What it would lose is the DECLARATION - the repo would stop stating a protection that ADR-0010's
// employee-readable corpus depends on, and would be relying silently on an account default it does
// not control. That is worth one assertion per property on the stack that ships.
describe('the production corpus bucket keeps the protections it declares', () => {
  const corpusBucket = (): Record<string, unknown> => {
    const app = new App({ context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' } });
    const buckets = Template.fromStack(buildIngestionStack(app, false)).findResources('AWS::S3::Bucket');
    const entries = Object.entries(buckets);
    expect(entries.length, 'no bucket in the ingestion stack - it changed shape').toBeGreaterThan(0);
    const corpus = entries.find(([id]) => id.startsWith('CorpusBucket'));
    expect(corpus, 'no CorpusBucket - it was renamed, so this check stopped looking at it').toBeDefined();
    return (corpus![1] as { Properties: Record<string, unknown> }).Properties;
  };

  it('blocks public access on all four settings, not three of them', () => {
    expect(corpusBucket().PublicAccessBlockConfiguration).toEqual({
      BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true,
    });
  });

  it('declares encryption at rest rather than inheriting whatever the account defaults to', () => {
    expect(corpusBucket().BucketEncryption).toEqual({
      ServerSideEncryptionConfiguration: [{ ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }],
    });
  });
});

