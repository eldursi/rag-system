import { describe, expect, it } from 'vitest';
import { assertDeployableProductionConfig, assertExpectedAccount, contextArguments, parseDeploymentConfig, PRODUCTION_STACKS } from '../infra/deployment-config.js';

const valid = {
  schemaVersion: 2,
  environment: 'prod',
  expectedAccountId: '123456789012',
  region: 'eu-west-1',
  targetStacks: [...PRODUCTION_STACKS],
  context: {
    modelArn: 'arn:aws:bedrock:eu-west-1:123456789012:inference-profile/eu.example',
    dailyCap: 2000,
    allowedCidrs: ['198.51.100.0/24'],
    allowedOrigins: ['https://backstage.example.com'],
    gitlabProjects: ['group/approved-repository'],
    gitlabBaseUrl: 'https://gitlab.example.com',
    confluenceSpaces: ['ENG'],
    confluenceBaseUrl: 'https://company.atlassian.net',
    captureAttachments: false,
    groundingThreshold: 0.7,
    numberOfResults: 12,
    suppressDeprecated: true,
    generationPromptTemplate: 'off',
    queryDecomposition: false,
    opsAlertEmail: 'hiba@example.com',
  },
};

describe('production deployment configuration', () => {
  it('permits only the explicit production stack pair and emits all reviewed context', () => {
    const config = parseDeploymentConfig(valid);
    expect(contextArguments(config)).toEqual([
      '--context', 'env=prod', '--context', `modelArn=${valid.context.modelArn}`, '--context', 'dailyCap=2000',
      '--context', 'allowedCidrs=198.51.100.0/24', '--context', 'allowedOrigins=https://backstage.example.com',
      '--context', 'gitlabProjects=group/approved-repository', '--context', 'gitlabBaseUrl=https://gitlab.example.com',
      '--context', 'confluenceSpaces=ENG', '--context', 'confluenceBaseUrl=https://company.atlassian.net',
      '--context', 'captureAttachments=false', '--context', 'groundingThreshold=0.7', '--context', 'numberOfResults=12',
      '--context', 'suppressDeprecated=true', '--context', 'generationPromptTemplate=off', '--context', 'queryDecomposition=off',
      '--context', 'opsAlertEmail=hiba@example.com',
    ]);
    expect(() => assertDeployableProductionConfig(config)).not.toThrow();
  });

  it('rejects an accidental legacy or optional stack before AWS identity is consulted', () => {
    expect(() => parseDeploymentConfig({ ...valid, targetStacks: ['RagStack', 'RagRetrievalStack'] })).toThrow('targetStacks must be exactly');
  });

  it('rejects the prior deployment-config schema before any AWS action', () => {
    expect(() => parseDeploymentConfig({ ...valid, schemaVersion: 1 })).toThrow('schemaVersion must be 2');
  });

  it('rejects a valid but wrong AWS account before CDK diff or deploy', () => {
    expect(() => assertExpectedAccount(parseDeploymentConfig(valid), '210987654321')).toThrow('AWS account mismatch');
  });

  it('rejects secrets and attachment capture in checked-in deployment config', () => {
    expect(() => parseDeploymentConfig({ ...valid, token: 'not-allowed' })).toThrow('forbidden');
    expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, captureAttachments: true } })).toThrow('captureAttachments must be false');
  });

  it('lets the repository template validate structurally but prevents it reaching AWS', () => {
    const template = parseDeploymentConfig({
      ...valid,
      expectedAccountId: '000000000000',
      context: { ...valid.context, modelArn: 'arn:aws:bedrock:eu-west-1:000000000000:inference-profile/replace-me', allowedCidrs: ['203.0.113.0/24'], gitlabProjects: [], gitlabBaseUrl: 'https://gitlab.example.invalid/replace-me', confluenceSpaces: [], confluenceBaseUrl: 'https://example.atlassian.net', opsAlertEmail: 'replace-me@example.invalid' },
    });
    expect(() => assertDeployableProductionConfig(template)).toThrow('destination-account placeholder');
  });

  it('requires a real ops recipient before a production review can reach AWS', () => {
    const config = parseDeploymentConfig({ ...valid, context: { ...valid.context, opsAlertEmail: 'replace-me@example.invalid' } });
    expect(() => assertDeployableProductionConfig(config)).toThrow('opsAlertEmail');
  });
});
