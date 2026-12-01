// createQueryGuardrails (infra/constructs/query-guardrails.ts): the query role may ApplyGuardrail on both
// guardrails it builds, so neither the grounding check nor the in-call guardrail is denied at runtime.
import { describe, it, expect } from 'vitest';
import { synthRetrieval } from './support/synth.js';

describe('query guardrails: ApplyGuardrail grant', () => {
  it('grants bedrock:ApplyGuardrail on the ARN of every synthesized guardrail', () => {
    const template = synthRetrieval();
    const guardrailIds = Object.keys(template.findResources('AWS::Bedrock::Guardrail'));
    expect(guardrailIds).toHaveLength(2);
    const statements = Object.values(template.findResources('AWS::IAM::Policy')).flatMap(
      (p) => (p as { Properties: { PolicyDocument: { Statement: { Action: unknown; Resource: unknown }[] } } })
        .Properties.PolicyDocument.Statement,
    );
    const apply = statements.filter((s) => [s.Action].flat().includes('bedrock:ApplyGuardrail'));
    const resources = JSON.stringify(apply.map((s) => s.Resource));
    for (const id of guardrailIds) expect(resources).toContain(JSON.stringify({ 'Fn::GetAtt': [id, 'GuardrailArn'] }));
  });
});
