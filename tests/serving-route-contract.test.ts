// The Lambda dispatches on a string. CDK creates the path. Nothing connected them.
//
// `src/adapters/serving/entry.ts` is the real Lambda entrypoint, and it routes on one comparison:
//
//     event.resource === '/feedback' ? feedbackHandler(event) : queryHandler(event, context)
//
// The path it compares against is created three layers away, by `api.root.addResource('feedback')`
// in `query-api-construct.ts`. Rename it there — or add a stage prefix, or nest it — and nothing
// fails. The API serves the new path, `entry.ts` never matches it, and **every feedback POST falls
// through to the query handler**, because the dispatch is a ternary with no third branch.
//
// That failure is quiet in the worst way. Feedback is what the eval harness harvests (ADR-0002),
// so it would degrade without an alarm: no 5xx, no error rate, just a verdict nobody records.
//
// The literal is read out of `entry.ts` rather than copied here. A copy would keep passing while
// the entrypoint changed underneath it, which is the same mistake this file exists to catch.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../infra/retrieval-stack.js';

/** The resource path `entry.ts` treats as feedback, read from the entrypoint's own source. */
function feedbackPathFromEntrypoint(): string {
  const entry = readFileSync(new URL('../src/adapters/serving/entry.ts', import.meta.url), 'utf8');
  const m = entry.match(/event\.resource\s*===\s*'([^']+)'/);
  expect(m, 'entry.ts no longer dispatches on event.resource — this contract has moved').not.toBeNull();
  return m![1]!;
}

/**
 * Path parts of every API Gateway resource in the synthesized retrieval stack.
 *
 * The context below is deliberately production-shaped rather than the CDK defaults: the feedback
 * resource only exists when a feedback table is provided, and a default synth produces a stack
 * that never ships. Mirrors `tests/fitness/env-contract.fitness.test.ts`, for the same reason.
 */
function synthesizedResourcePaths(): string[] {
  const app = new App({
    context: {
      modelArn: 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.anthropic.test',
      dailyCap: '10',
      allowedCidrs: '203.0.113.0/24',
      allowedOrigins: 'https://backstage.example.test',
      gitlabProjects: 'group/repo',
      gitlabBaseUrl: 'https://gitlab.example.test',
      confluenceSpaces: 'ENG',
      confluenceBaseUrl: 'https://example.atlassian.net',
      captureAttachments: 'false',
      groundingThreshold: '0.7',
      numberOfResults: '12',
      suppressDeprecated: 'true',
      generationPromptTemplate: 'off',
      queryDecomposition: 'off',
      opsAlertEmail: 'ops@example.test',
    },
  });
  const ingestion = buildIngestionStack(app, false);
  const retrieval = buildRetrievalStack(app, ingestion, false);
  const resources = Template.fromStack(retrieval).findResources('AWS::ApiGateway::Resource');
  return Object.values(resources).map(
    (r) => `/${(r as { Properties: { PathPart: string } }).Properties.PathPart}`,
  );
}

const ENTRY_FEEDBACK_PATH = feedbackPathFromEntrypoint();
const PATHS = synthesizedResourcePaths();

describe('the Lambda dispatches on a path the API actually serves', () => {
  it('synthesizes some API resources (a contract checked against nothing always passes)', () => {
    expect(PATHS.length).toBeGreaterThan(0);
    expect(PATHS).toContain('/query');
  });

  it('the path entry.ts routes to the feedback handler exists on the API', () => {
    expect(
      PATHS,
      `entry.ts dispatches feedback on "${ENTRY_FEEDBACK_PATH}", which the API does not serve. ` +
        'Every feedback POST would fall through to the query handler, silently.',
    ).toContain(ENTRY_FEEDBACK_PATH);
  });

  it('feedback and query are different paths, so the fall-through branch means something', () => {
    // If these ever collapsed to one path the ternary would be decorative, and one of the two
    // handlers would become unreachable.
    expect(ENTRY_FEEDBACK_PATH).not.toBe('/query');
  });
});

describe('the browser allowlist entry.ts builds from the environment', () => {
  // `entry.ts` reads TRUSTED_ORIGINS itself rather than through compose.ts, so the composition
  // root's own validation never sees it. The env-contract fitness test asserts the variable is
  // PRESENT on the synthesized Lambda; this pins what the parsing does with what it finds, which
  // is the half that decides whether a browser is admitted.
  const parse = (raw: string | undefined) => (raw ?? '').split(',').filter(Boolean);

  it('is the same expression entry.ts uses', () => {
    // Guards the copy above against drifting from the entrypoint it models.
    const entry = readFileSync(new URL('../src/adapters/serving/entry.ts', import.meta.url), 'utf8');
    expect(entry).toContain(".split(',').filter(Boolean)");
    expect(entry).toContain('TRUSTED_ORIGINS');
  });

  it('an unset or empty value admits NO browser origin, rather than all of them', () => {
    // Fail-closed is the whole point: P1 replaced a wildcard CORS policy with this.
    expect(parse(undefined)).toEqual([]);
    expect(parse('')).toEqual([]);
    expect(parse(',,')).toEqual([]);
  });

  it('carries through the origins it is given', () => {
    expect(parse('https://a.test,https://b.test')).toEqual(['https://a.test', 'https://b.test']);
  });
});
