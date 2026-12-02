// Architecture test (D-107, D-138, ADR-0008): the query role's security-critical grants, synth-level. It reads
// the Spend stop (GetItem) and updates the counter (UpdateItem) with no transaction, and the
// contextual grounding filter must BLOCK.
import { describe, it, expect } from 'vitest';
import { Match, type Template } from 'aws-cdk-lib/assertions';
import { EU_INFERENCE_REGIONS } from '../../infra/config.js';
import { policyStatements, synthRetrieval } from '../support/synth.js';

const template = (context: Record<string, unknown> = {}): Template => synthRetrieval(context);

describe('architecture: /query IAM + Guardrail (ADR-0007, ADR-0008)', () => {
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

  // ADR-0023 amends D-164: Query is restricted to the exact table.
  it('grants Query only on the exact table and no Scan', () => {
    const t = template();
    const json = JSON.stringify(t.toJSON());
    expect(json).not.toContain('dynamodb:Scan');
    expect(json).toContain('dynamodb:BatchGetItem');
    const query = policyStatements(t).filter((s) =>
      (Array.isArray(s.Action) ? s.Action : [s.Action]).includes('dynamodb:Query'));
    expect(query).toHaveLength(1);
    expect(JSON.stringify(query[0].Resource)).toContain('ExactIndexTable');
  });
});
