// Fitness test: locks the security-critical IAM grants + Guardrail config that the Codex full
// review (2026-06-22) added, so a future refactor of the constructs can't silently drop them and
// still synth green. These are SYNTH-LEVEL assertions (no live AWS) - they guard regressions in:
//   H1  cost Lambda needs dynamodb:TransactWriteItems (DynamoCostGuard does an atomic TransactWrite)
//   H3  the Guardrail's contextual-grounding filter must BLOCK (ADR-0008 BLOCK-only)
//   H5  the agentic loop needs bedrock:InvokeModelWithResponseStream + GetDocumentContent
//   M6  the managed-KB service role must be RETAINed alongside the KB under prod RemovalPolicy
import { describe, it, expect } from 'vitest';
import { App, RemovalPolicy } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { RagStack } from '../../infra/app.js';

function template(props: { removalPolicy?: RemovalPolicy } = {}): Template {
  const app = new App();
  const stack = new RagStack(app, 'IamFitnessStack', { env: { region: 'eu-west-1' }, ...props });
  return Template.fromStack(stack);
}

describe('fitness: /query IAM + Guardrail (Codex full-review hardening)', () => {
  // H1: grantReadWriteData does NOT include the transaction action, but the cost guard does the
  // cap+kill-switch+idempotency as one TransactWrite - without this the first agentic call 403s.
  it('grants dynamodb:TransactWriteItems to the query Lambda', () => {
    expect(JSON.stringify(template().toJSON())).toContain('dynamodb:TransactWriteItems');
  });

  // H5: the agentic retrieval loop streams the planning LLM and reads source docs.
  it('grants the agentic-loop Bedrock streaming + document actions', () => {
    const json = JSON.stringify(template().toJSON());
    expect(json).toContain('bedrock:InvokeModelWithResponseStream');
    expect(json).toContain('bedrock:GetDocumentContent');
  });

  // H3: the contextual-grounding filter must be BLOCK (not the NONE default) - ADR-0008 BLOCK-only.
  it('synthesizes the Guardrail GROUNDING filter with Action BLOCK', () => {
    template().hasResourceProperties('AWS::Bedrock::Guardrail', {
      ContextualGroundingPolicyConfig: {
        FiltersConfig: Match.arrayWith([Match.objectLike({ Type: 'GROUNDING', Action: 'BLOCK' })]),
      },
    });
  });

  // M6: the KB SERVICE role must follow the KB's removal policy - Retain under prod RETAIN (else
  // stack deletion can orphan a retained KB pointing at a deleted role), Delete under dev DESTROY.
  // (We target the KB role by logical id; the API Gateway account-level CloudWatch role is always
  // Retain by CDK default and is unrelated.)
  const kbRoleDeletionPolicy = (t: Template): string | undefined => {
    const roles = t.findResources('AWS::IAM::Role');
    const entry = Object.entries(roles).find(([id]) => id.includes('KbServiceRole'));
    return (entry?.[1] as { DeletionPolicy?: string } | undefined)?.DeletionPolicy;
  };

  it('retains the KB service role under RemovalPolicy.RETAIN', () => {
    expect(kbRoleDeletionPolicy(template({ removalPolicy: RemovalPolicy.RETAIN }))).toBe('Retain');
  });

  it('deletes the KB service role under the default (DESTROY) policy', () => {
    expect(kbRoleDeletionPolicy(template())).toBe('Delete');
  });
});
