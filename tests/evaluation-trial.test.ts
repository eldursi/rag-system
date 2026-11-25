// D-153 (ticket 73): the side-by-side trial of the 2 AWS judges, opt-in by context `evalTrial=on`
// (owner, 2026-11-25: "Do both sides and then I can decide"). Judge A: a Bedrock RAG evaluation job
// with our own answers. Judge B: AgentCore Evaluations, with 1 custom judge on our eu. model profile.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../infra/retrieval-stack.js';

const MODEL = 'arn:aws:bedrock:eu-west-1:123456789012:inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0';

function retrieval(context: Record<string, unknown>): Template {
  const app = new App({ context });
  return Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
}

describe('evaluation trial resources (D-153)', () => {
  it('creates nothing unless the context turns it on', () => {
    const t = retrieval({ modelArn: MODEL });
    t.resourceCountIs('AWS::BedrockAgentCore::Evaluator', 0);
    expect(JSON.stringify(t.findResources('AWS::IAM::Role'))).not.toContain('evaluation-job');
  });

  it('needs a model for the custom judge', () => {
    expect(() => retrieval({ evalTrial: 'on' })).toThrow(/evalTrial needs modelArn/);
  });

  describe('when on', () => {
    const t = retrieval({ evalTrial: 'on', modelArn: MODEL });

    it('keeps eval data in a private bucket for 30 days', () => {
      t.hasResourceProperties('AWS::S3::Bucket', {
        PublicAccessBlockConfiguration: Match.objectLike({ BlockPublicAcls: true, RestrictPublicBuckets: true }),
        LifecycleConfiguration: { Rules: Match.arrayWith([Match.objectLike({ ExpirationInDays: 30, Status: 'Enabled' })]) },
      });
    });

    // The trial's own role and policy, by logical id. The ARNs are Fn::Join tokens, so the checks
    // read the JSON text.
    const entries = (type: string) => Object.entries(t.findResources(type))
      .filter(([logicalId]) => logicalId.startsWith('EvaluationTrialJobRole'));

    it('lets only this account\'s Bedrock evaluation jobs assume the job role', () => {
      const roles = entries('AWS::IAM::Role');
      expect(roles).toHaveLength(1);
      const trust = JSON.stringify((roles[0][1].Properties as { AssumeRolePolicyDocument: unknown }).AssumeRolePolicyDocument);
      expect(trust).toContain('"Service":"bedrock.amazonaws.com"');
      expect(trust).toContain('aws:SourceAccount');
      expect(trust).toContain('aws:SourceArn');
      expect(trust).toContain(':evaluation-job/*');
    });

    it('lets the job role call judge models in EU Regions only', () => {
      const policies = entries('AWS::IAM::Policy');
      expect(policies).toHaveLength(1);
      const policy = JSON.stringify(policies[0][1]);
      expect(policy).toContain('bedrock:CreateModelInvocationJob');
      expect(policy).toContain(':bedrock:eu-*::foundation-model/*');
      expect(policy).not.toMatch(/bedrock:\*::foundation-model/);
    });

    it('creates 1 custom AgentCore judge on the configured eu. model profile', () => {
      t.resourceCountIs('AWS::BedrockAgentCore::Evaluator', 1);
      t.hasResourceProperties('AWS::BedrockAgentCore::Evaluator', {
        Level: 'TRACE',
        EvaluatorConfig: {
          LlmAsAJudge: Match.objectLike({
            ModelConfig: { BedrockEvaluatorModelConfig: Match.objectLike({ ModelId: MODEL }) },
            Instructions: Match.stringLikeRegexp('\\{context\\}'),
          }),
        },
      });
    });

    it('gives the harness the bucket, the role and the judge as stack outputs', () => {
      const outputs = Object.keys(t.findOutputs('*'));
      for (const name of ['EvalTrialBucket', 'EvalTrialJobRoleArn', 'EvalTrialJudgeArn']) {
        expect(outputs.some((o) => o.startsWith(name)), name).toBe(true);
      }
    });
  });
});
