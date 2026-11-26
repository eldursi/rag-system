// Fitness: the query role holds the grants the query path needs (D-100, D-107).
// Fitness test: locks the security-critical IAM grants + Guardrail config, so a future refactor of
// the constructs can't silently drop them and still synth green. These are SYNTH-LEVEL assertions
// (no live AWS) - they guard regressions in:
//   - the query Lambda reads the kill switch (GetItem) and updates the day counter (UpdateItem), and
//     holds no dynamodb:TransactWriteItems: the cost guard uses no transaction (ADR-0007
//     amendment 2026-11-25, D-138)
//   - the Guardrail's contextual-grounding filter must BLOCK (ADR-0008 BLOCK-only)
// Built on RagRetrievalStack since the legacy RagStack was deleted (D-109). The managed-KB engine's
// grant test went with that engine (D-127).
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { EU_INFERENCE_REGIONS } from '../../infra/config.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';

function template(): Template {
  const app = new App();
  return Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
}

describe('fitness: /query IAM + Guardrail (ADR-0007, ADR-0008)', () => {
  // The cost guard is 1 strongly consistent GetItem plus 1 conditional UpdateItem (D-138).
  // grantReadWriteData covers both; the transaction action is no longer needed (least privilege).
  it('grants dynamodb:GetItem and dynamodb:UpdateItem, and no dynamodb:TransactWriteItems', () => {
    const json = JSON.stringify(template().toJSON());
    expect(json).toContain('dynamodb:GetItem');
    expect(json).toContain('dynamodb:UpdateItem');
    expect(json).not.toContain('dynamodb:TransactWriteItems');
  });

  // The contextual-grounding filter must be BLOCK (not the NONE default) - ADR-0008 BLOCK-only.
  it('synthesizes the Guardrail GROUNDING filter with Action BLOCK', () => {
    template().hasResourceProperties('AWS::Bedrock::Guardrail', {
      ContextualGroundingPolicyConfig: {
        FiltersConfig: Match.arrayWith([Match.objectLike({ Type: 'GROUNDING', Action: 'BLOCK' })]),
      },
    });
  });

  // D-164: the eu. profile routes to 6 EU Regions; the model grant names them, never `*`.
  it('grants foundation-model ARNs only in the EU_INFERENCE_REGIONS, with no wildcard Region', () => {
    const json = JSON.stringify(template().toJSON());
    expect(json).not.toContain('arn:aws:bedrock:*::foundation-model');
    for (const region of EU_INFERENCE_REGIONS) expect(json).toContain(`arn:aws:bedrock:${region}::foundation-model/*`);
    const regions = [...json.matchAll(/arn:aws:bedrock:([a-z0-9*-]+)::foundation-model/g)].map((m) => m[1]);
    expect(new Set(regions)).toEqual(new Set(EU_INFERENCE_REGIONS));
  });

  // D-164: the query Lambda only BatchGets the exact and freshness tables (no Scan, no Query).
  it('grants no dynamodb:Scan or dynamodb:Query on any role', () => {
    const json = JSON.stringify(template().toJSON());
    expect(json).not.toContain('dynamodb:Scan');
    expect(json).not.toContain('dynamodb:Query');
    expect(json).toContain('dynamodb:BatchGetItem');
  });
});
