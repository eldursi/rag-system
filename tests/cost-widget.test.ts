// Ticket 75 (D-153): the dashboard shows the model cost per day and per answered question, from
// Bedrock's own token metrics on our application inference profile, priced from
// deployment/unit-prices.json (configuration, not code). Proven in dev on 2026-11-25: the profile's
// InputTokenCount equals the CloudTrail sums, model calls inside RetrieveAndGenerate included.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Annotations, Match, Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../infra/retrieval-stack.js';
import { unitPrices } from '../infra/config.js';

const PRICED = 'arn:aws:bedrock:eu-west-1:123456789012:inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0';
const UNPRICED = 'arn:aws:bedrock:eu-west-1:123456789012:inference-profile/eu.example-unpriced';

function build(context: Record<string, unknown>) {
  const app = new App({ context });
  const retrieval = buildRetrievalStack(app, buildIngestionStack(app, false), false);
  const template = Template.fromStack(retrieval);
  const dashboards = Object.values(template.findResources('AWS::CloudWatch::Dashboard'));
  expect(dashboards).toHaveLength(1);
  const body = JSON.stringify(dashboards[0].Properties.DashboardBody);
  return { retrieval, body };
}

describe('cost widget (ticket 75, D-153)', () => {
  it('reads the price of the configured model from deployment/unit-prices.json', () => {
    const price = unitPrices().models['eu.anthropic.claude-haiku-4-5-20251001-v1:0'];
    expect(price).toEqual(expect.objectContaining({ inputUsdPerMillion: 1.1, outputUsdPerMillion: 5.5 }));
  });

  it('shows model cost per day and per answered question for a priced model', () => {
    const { body } = build({ modelArn: PRICED });
    expect(body).toContain('Model cost per day (USD)');
    expect(body).toContain('Model cost per answered question (USD)');
    // Token metrics of our own application inference profile, not of the shared system profile.
    expect(body).toContain('InputTokenCount');
    expect(body).toContain('OutputTokenCount');
    expect(body).toContain('InferenceProfileId');
    // The prices come from the file: 1.1 and 5.5 USD per million tokens.
    expect(body).toMatch(/1\.1\b/);
    expect(body).toMatch(/5\.5\b/);
  });

  it('leaves the cost widgets out, with a warning, when the model has no price', () => {
    const { retrieval, body } = build({ modelArn: UNPRICED });
    expect(body).not.toContain('Model cost per day (USD)');
    Annotations.fromStack(retrieval).hasWarning('*', Match.stringLikeRegexp('No unit price for model eu\\.example-unpriced'));
  });

  it('leaves the cost widgets out when no model is configured', () => {
    const { body } = build({});
    expect(body).not.toContain('Model cost per day (USD)');
  });

  it('shows the text units of both guardrails, as counts', () => {
    const { body } = build({ modelArn: PRICED });
    expect(body).toContain('Guardrail text units per day');
    expect(body).toContain('TextUnitCount');
    expect((body.match(/GuardrailArn/g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
});
