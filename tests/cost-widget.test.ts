// The dashboard shows model cost per day and per answered question, from Bedrock token metrics on
// our application inference profile, priced from deployment/unit-prices.json (D-153).
import { describe, it, expect } from 'vitest';
import { Annotations, Match } from 'aws-cdk-lib/assertions';
import { unitPrices } from '../infra/config.js';
import { synthStacks } from './support/synth.js';

const PRICED = 'arn:aws:bedrock:eu-west-1:123456789012:inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0';
const UNPRICED = 'arn:aws:bedrock:eu-west-1:123456789012:inference-profile/eu.example-unpriced';

function build(context: Record<string, unknown>) {
  const { retrieval, retrievalTemplate: template } = synthStacks(context);
  const dashboards = Object.values(template.findResources('AWS::CloudWatch::Dashboard'));
  expect(dashboards).toHaveLength(1);
  const body = JSON.stringify(dashboards[0].Properties.DashboardBody);
  return { retrieval, body };
}

const PRICE = unitPrices().models['eu.anthropic.claude-haiku-4-5-20251001-v1:0']!;

describe('cost widget (D-153)', () => {
  it('shows model cost per day and per answered question for a priced model', () => {
    const { body } = build({ modelArn: PRICED });
    expect(body).toContain('Model cost per day (USD)');
    expect(body).toContain('Model cost per answered question (USD)');
    // Token metrics of our own application inference profile, not of the shared system profile.
    expect(body).toContain('InputTokenCount');
    expect(body).toContain('OutputTokenCount');
    expect(body).toContain('InferenceProfileId');
    // The prices come from deployment/unit-prices.json.
    expect(body).toContain(String(PRICE.inputUsdPerMillion));
    expect(body).toContain(String(PRICE.outputUsdPerMillion));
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
