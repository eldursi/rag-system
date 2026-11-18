// Model selection on the dev/default synth path (production goes through deployment-config and is
// tested in deployment-config.test.ts). Models must be swappable by context alone, without letting
// a non-EU inference profile through: prompts carry retrieved document text.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../infra/retrieval-stack.js';

const GEN = 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.anthropic.gen';
const JUDGE = 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.anthropic.judge';

function synth(context: Record<string, unknown>): Template {
  const app = new App({ context });
  const ingestion = buildIngestionStack(app, false);
  return Template.fromStack(buildRetrievalStack(app, ingestion, false));
}

function queryLambdaEnv(template: Template): Record<string, unknown> {
  const fns = Object.values(template.findResources('AWS::Lambda::Function')).filter(
    (fn) => (fn as any).Properties?.Environment?.Variables?.KNOWLEDGE_BASE_ID !== undefined,
  );
  expect(fns).toHaveLength(1);
  return (fns[0] as any).Properties.Environment.Variables;
}

describe('model configuration on the retrieval stack', () => {
  it('passes a separate answerability model to the query Lambda', () => {
    const env = queryLambdaEnv(synth({ modelArn: GEN, answerabilityModelArn: JUDGE }));
    expect(env.MODEL_ARN).toBe(GEN);
    expect(env.ANSWERABILITY_MODEL_ARN).toBe(JUDGE);
  });

  it('leaves ANSWERABILITY_MODEL_ARN unset when not configured', () => {
    expect(queryLambdaEnv(synth({ modelArn: GEN })).ANSWERABILITY_MODEL_ARN).toBeUndefined();
  });

  it('lets the query role invoke the answerability model', () => {
    const policies = JSON.stringify(synth({ modelArn: GEN, answerabilityModelArn: JUDGE }).findResources('AWS::IAM::Policy'));
    expect(policies).toContain(JUDGE);
  });

  // D-56: the tagged application inference profile is the generation model. Synth stays AWS-free,
  // so it accepts the opaque ARN; the deploy preflight resolves and checks its destinations.
  it('accepts a tagged application inference profile and lets the query role invoke it', () => {
    const app = 'arn:aws:bedrock:eu-west-1:111122223333:application-inference-profile/a1b2c3d4e5f6';
    const template = synth({ modelArn: app });
    expect(queryLambdaEnv(template).MODEL_ARN).toBe(app);
    expect(JSON.stringify(template.findResources('AWS::IAM::Policy'))).toContain(app);
  });

  it('refuses a global or non-EU inference profile for either model', () => {
    const global = 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/global.anthropic.x';
    expect(() => synth({ modelArn: global })).toThrow(/EU/);
    expect(() => synth({ modelArn: GEN, answerabilityModelArn: global })).toThrow(/EU/);
  });
});
