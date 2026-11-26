// Model selection on the dev/default synth path (production goes through deployment-config and is
// tested in deployment-config.test.ts). Models must be swappable by context alone, without letting
// a non-EU inference profile through: prompts carry retrieved document text.
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { EU_INFERENCE_REGIONS } from '../infra/config.js';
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
  // D-107: each env var holds the ARN of the stack's tagged copy of that model (a deploy-time
  // reference, not the source ARN); the block at the end of this file pins which copy.
  it('passes a separate answerability model to the query Lambda', () => {
    const env = queryLambdaEnv(synth({ modelArn: GEN, answerabilityModelArn: JUDGE }));
    expect(env.MODEL_ARN).toBeDefined();
    expect(env.ANSWERABILITY_MODEL_ARN).toBeDefined();
    expect(env.ANSWERABILITY_MODEL_ARN).not.toEqual(env.MODEL_ARN);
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

// Ticket 26 (D-104): the embedding model is configuration (context `embeddingModelArn`), with Titan
// Text Embeddings V2 as the default. Changing it replaces the KB index (D-22).
describe('embedding model configuration on the ingestion stack', () => {
  const kbEmbeddingModel = (context: Record<string, unknown>): unknown => {
    const kb = Object.values(Template.fromStack(buildIngestionStack(new App({ context }), false)).findResources('AWS::Bedrock::KnowledgeBase'));
    expect(kb).toHaveLength(1);
    return JSON.stringify((kb[0] as any).Properties.KnowledgeBaseConfiguration.VectorKnowledgeBaseConfiguration.EmbeddingModelArn);
  };

  it('defaults to Titan Text Embeddings V2 in eu-west-1', () => {
    expect(kbEmbeddingModel({})).toContain('foundation-model/amazon.titan-embed-text-v2:0');
  });

  it('takes the embedding model from context', () => {
    const arn = 'arn:aws:bedrock:eu-west-1::foundation-model/cohere.embed-multilingual-v3';
    expect(kbEmbeddingModel({ embeddingModelArn: arn })).toBe(JSON.stringify(arn));
  });

  it('refuses an embedding model outside eu-west-1 or that is not a foundation model', () => {
    expect(() => kbEmbeddingModel({ embeddingModelArn: 'arn:aws:bedrock:us-east-1::foundation-model/amazon.titan-embed-text-v2:0' })).toThrow(/embeddingModelArn/);
    expect(() => kbEmbeddingModel({ embeddingModelArn: 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.x' })).toThrow(/embeddingModelArn/);
  });
});

// Ticket 58 (D-107): CDK makes the tagged application inference profile. The deployer names only
// the source profile (context `modelArn`). The stack copies it into a profile tagged
// `project=rag-system`, and the query Lambda calls that copy, so the budget sees model spend.
describe('the tagged application inference profile is part of the stack', () => {
  const APP_PROFILE = 'arn:aws:bedrock:eu-west-1:111122223333:application-inference-profile/a1b2c3d4e5f6';
  const profiles = (template: Template) => Object.entries(template.findResources('AWS::Bedrock::ApplicationInferenceProfile')) as [string, any][];
  const arnOf = (logicalId: string) => ({ 'Fn::GetAtt': [logicalId, 'InferenceProfileArn'] });

  it('copies modelArn into 1 profile tagged project=rag-system, and MODEL_ARN points at it', () => {
    const template = synth({ modelArn: GEN });
    const found = profiles(template);
    expect(found).toHaveLength(1);
    const [id, resource] = found[0];
    expect(resource.Properties.ModelSource).toEqual({ CopyFrom: GEN });
    expect(resource.Properties.Tags).toContainEqual({ Key: 'project', Value: 'rag-system' });
    expect(queryLambdaEnv(template).MODEL_ARN).toEqual(arnOf(id));
  });

  it('makes a second profile for a different answerability model', () => {
    const template = synth({ modelArn: GEN, answerabilityModelArn: JUDGE });
    const found = profiles(template);
    expect(found.map(([, r]) => r.Properties.ModelSource.CopyFrom).sort()).toEqual([GEN, JUDGE].sort());
    const judgeId = found.find(([, r]) => r.Properties.ModelSource.CopyFrom === JUDGE)![0];
    const env = queryLambdaEnv(template);
    expect(env.ANSWERABILITY_MODEL_ARN).toEqual(arnOf(judgeId));
    expect(env.MODEL_ARN).not.toEqual(env.ANSWERABILITY_MODEL_ARN);
  });

  it('reuses the generation profile when the answerability model is the same', () => {
    const template = synth({ modelArn: GEN, answerabilityModelArn: GEN });
    expect(profiles(template)).toHaveLength(1);
    const env = queryLambdaEnv(template);
    expect(env.ANSWERABILITY_MODEL_ARN).toEqual(env.MODEL_ARN);
  });

  it('passes a hand-made application profile through without wrapping it again', () => {
    const template = synth({ modelArn: APP_PROFILE, answerabilityModelArn: APP_PROFILE });
    expect(profiles(template)).toHaveLength(0);
    expect(queryLambdaEnv(template)).toMatchObject({ MODEL_ARN: APP_PROFILE, ANSWERABILITY_MODEL_ARN: APP_PROFILE });
  });

  it('wraps a system profile and passes an application profile through in one stack', () => {
    const template = synth({ modelArn: GEN, answerabilityModelArn: APP_PROFILE });
    expect(profiles(template)).toHaveLength(1);
    expect(queryLambdaEnv(template).ANSWERABILITY_MODEL_ARN).toBe(APP_PROFILE);
  });

  it('makes no profile when modelArn is not set (the dev default)', () => {
    expect(profiles(synth({}))).toHaveLength(0);
  });

  // Invoking an application profile needs bedrock:InvokeModel on the profile, on its source
  // profile and on the foundation models the source routes to.
  it('lets the query role invoke the profile, its source profile and the foundation models', () => {
    const template = synth({ modelArn: GEN });
    const [id] = profiles(template)[0];
    const invokeResources = Object.values(template.findResources('AWS::IAM::Policy'))
      .flatMap((p: any) => p.Properties.PolicyDocument.Statement)
      .filter((s: any) => [s.Action].flat().includes('bedrock:InvokeModel'))
      .flatMap((s: any) => [s.Resource].flat());
    expect(invokeResources).toContainEqual(arnOf(id));
    expect(invokeResources).toContain(GEN);
    for (const region of EU_INFERENCE_REGIONS) expect(invokeResources).toContain(`arn:aws:bedrock:${region}::foundation-model/*`);
  });

  // The name changes with the source: CloudFormation replaces the profile when ModelSource
  // changes, and it cannot create the new one under a name the old one still holds.
  it('names the profile after the stack and its source, so a model change can replace it', () => {
    const name = (modelArn: string) => profiles(synth({ modelArn }))[0][1].Properties.InferenceProfileName as string;
    expect(name(GEN)).toBe(name(GEN));
    expect(name(GEN)).toMatch(/^RagRetrievalStack-generation-[0-9a-f]{8}$/);
    expect(name(GEN)).not.toBe(name(JUDGE));
  });
});
