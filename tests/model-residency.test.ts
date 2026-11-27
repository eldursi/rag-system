// Deploy-time model residency check (D-56, extends D-45's assertEuModelArn). Prompts carry
// retrieved document text, so every region a model call can reach must be an allowed European
// region. Synth stays AWS-free: the deploy tooling resolves profiles through a resolver port, and
// these tests drive the check with a fake one.
import { describe, expect, it } from 'vitest';
import { EU_INFERENCE_REGIONS } from '../infra/config.js';
import {
  checkModelResidency,
  EU_GUARDRAIL_PROFILE_ID,
  guardrailProfileArn,
  parseGetInferenceProfile,
  type InferenceProfileResolver,
} from '../infra/model-residency.js';

const ACCOUNT = '111122223333';
const EU_PROFILE = `arn:aws:bedrock:eu-west-1:${ACCOUNT}:inference-profile/eu.anthropic.claude-haiku-4-5-20251001-v1:0`;
const APP_PROFILE = `arn:aws:bedrock:eu-west-1:${ACCOUNT}:application-inference-profile/a1b2c3d4e5f6`;
const fm = (region: string, id = 'anthropic.claude-haiku-4-5-20251001-v1:0') => `arn:aws:bedrock:${region}::foundation-model/${id}`;

function fakeResolver(profiles: Record<string, { type: string; regions: string[] }>): InferenceProfileResolver {
  return (arn) => {
    const p = profiles[arn];
    if (!p) throw new Error(`fake resolver: unknown ${arn}`);
    return { type: p.type, modelArns: p.regions.map((r) => fm(r)) };
  };
}

describe('model residency check at deploy', () => {
  it('defaults the allowed set to the 6 EU Regions the eu. profiles route to (D-204)', () => {
    expect([...EU_INFERENCE_REGIONS].sort()).toEqual(
      ['eu-central-1', 'eu-north-1', 'eu-south-1', 'eu-south-2', 'eu-west-1', 'eu-west-3'],
    );
  });

  it.each(['eu-west-2', 'eu-central-2'])('refuses %s by default: London and Zurich are not EU (D-204)', (region) => {
    const resolver = fakeResolver({ [APP_PROFILE]: { type: 'APPLICATION', regions: ['eu-west-1', region] } });
    expect(() => checkModelResidency([{ name: 'modelArn', arn: APP_PROFILE }], resolver)).toThrow(new RegExp(region));
  });

  it('passes a profile whose destinations are all allowed, and reports them', () => {
    const resolver = fakeResolver({ [EU_PROFILE]: { type: 'SYSTEM_DEFINED', regions: ['eu-west-1', 'eu-central-1', 'eu-west-3', 'eu-north-1'] } });
    expect(checkModelResidency([{ name: 'modelArn', arn: EU_PROFILE }], resolver)).toEqual([
      { name: 'modelArn', arn: EU_PROFILE, destinations: ['eu-central-1', 'eu-north-1', 'eu-west-1', 'eu-west-3'] },
    ]);
  });

  it('refuses a profile with any destination outside the allowed regions', () => {
    const resolver = fakeResolver({ [EU_PROFILE]: { type: 'SYSTEM_DEFINED', regions: ['eu-west-1', 'us-east-1'] } });
    expect(() => checkModelResidency([{ name: 'modelArn', arn: EU_PROFILE }], resolver)).toThrow(/modelArn.*us-east-1/);
  });

  it('refuses an application profile whose destinations include a non-allowed region', () => {
    const resolver = fakeResolver({ [APP_PROFILE]: { type: 'APPLICATION', regions: ['eu-west-1', 'il-central-1'] } });
    expect(() => checkModelResidency([{ name: 'modelArn', arn: APP_PROFILE }], resolver)).toThrow(/il-central-1/);
  });

  it('passes an application profile whose destinations are all allowed', () => {
    const resolver = fakeResolver({ [APP_PROFILE]: { type: 'APPLICATION', regions: ['eu-west-1', 'eu-central-1'] } });
    expect(checkModelResidency([{ name: 'modelArn', arn: APP_PROFILE }], resolver)[0].destinations).toEqual(['eu-central-1', 'eu-west-1']);
  });

  it('refuses a profile that resolves to no models, since nothing was proven', () => {
    const resolver: InferenceProfileResolver = () => ({ type: 'APPLICATION', modelArns: [] });
    expect(() => checkModelResidency([{ name: 'modelArn', arn: APP_PROFILE }], resolver)).toThrow(/no destination/);
  });

  it('requires a foundation-model ARN to be in eu-west-1, in-region with the data', () => {
    const none = fakeResolver({});
    expect(checkModelResidency([{ name: 'modelArn', arn: fm('eu-west-1') }], none)[0].destinations).toEqual(['eu-west-1']);
    expect(() => checkModelResidency([{ name: 'modelArn', arn: fm('eu-central-1') }], none)).toThrow(/eu-west-1/);
  });

  it('lets a reranker foundation-model ARN sit in an allowed EU region (Rerank exists only in eu-central-1)', () => {
    const none = fakeResolver({});
    const rerank = fm('eu-central-1', 'cohere.rerank-v3-5:0');
    expect(checkModelResidency([{ name: 'rerankerModelArn', arn: rerank, reranker: true }], none)[0].destinations).toEqual(['eu-central-1']);
    expect(() => checkModelResidency([{ name: 'rerankerModelArn', arn: fm('us-west-2', 'cohere.rerank-v3-5:0'), reranker: true }], none)).toThrow(/us-west-2/);
  });

  it('checks the eu. guardrail profile against its documented destinations without resolving it', () => {
    const neverCalled: InferenceProfileResolver = () => { throw new Error('GetInferenceProfile cannot resolve a guardrail profile'); };
    const guardrail = `arn:aws:bedrock:eu-west-1:${ACCOUNT}:guardrail-profile/eu.guardrail.v1:0`;
    expect(checkModelResidency([{ name: 'guardrailProfile', arn: guardrail }], neverCalled)[0].destinations)
      .toEqual(['eu-central-1', 'eu-north-1', 'eu-west-1', 'eu-west-3']);
    const us = `arn:aws:bedrock:us-east-1:${ACCOUNT}:guardrail-profile/us.guardrail.v1:0`;
    expect(() => checkModelResidency([{ name: 'guardrailProfile', arn: us }], neverCalled)).toThrow(/guardrailProfile/);
  });

  // The Standard tier (D-99) routes guardrail calls through this profile, so the deploy
  // check receives its ARN, built from the same constant the guardrail construct uses.
  it('builds the guardrail profile ARN the deploy check receives, and passes it', () => {
    const neverCalled: InferenceProfileResolver = () => { throw new Error('not resolvable'); };
    const arn = guardrailProfileArn('eu-west-1', ACCOUNT);
    expect(EU_GUARDRAIL_PROFILE_ID).toBe('eu.guardrail.v1:0');
    expect(arn).toBe(`arn:aws:bedrock:eu-west-1:${ACCOUNT}:guardrail-profile/eu.guardrail.v1:0`);
    expect(checkModelResidency([{ name: 'guardrailProfile', arn }], neverCalled)[0].destinations)
      .toEqual(['eu-central-1', 'eu-north-1', 'eu-west-1', 'eu-west-3']);
  });

  it('refuses an ARN it cannot classify rather than letting it through', () => {
    expect(() => checkModelResidency([{ name: 'modelArn', arn: 'arn:aws:bedrock:eu-west-1:1:provisioned-model/x' }], fakeResolver({}))).toThrow(/cannot classify/);
  });

  it('names every refused model at once', () => {
    const resolver = fakeResolver({ [EU_PROFILE]: { type: 'SYSTEM_DEFINED', regions: ['us-east-1'] } });
    expect(() => checkModelResidency([
      { name: 'modelArn', arn: EU_PROFILE },
      { name: 'answerabilityModelArn', arn: fm('eu-north-1') },
    ], resolver)).toThrow(/modelArn[\s\S]*answerabilityModelArn/);
  });
});

describe('GetInferenceProfile response parsing (the production resolver contract)', () => {
  it('reads type and models[].modelArn', () => {
    const json = JSON.stringify({ inferenceProfileArn: APP_PROFILE, type: 'APPLICATION', models: [{ modelArn: fm('eu-west-1') }, { modelArn: fm('eu-central-1') }] });
    expect(parseGetInferenceProfile(json)).toEqual({ type: 'APPLICATION', modelArns: [fm('eu-west-1'), fm('eu-central-1')] });
  });

  it('refuses a response without a models list', () => {
    expect(() => parseGetInferenceProfile(JSON.stringify({ type: 'APPLICATION' }))).toThrow(/models/);
  });
});
