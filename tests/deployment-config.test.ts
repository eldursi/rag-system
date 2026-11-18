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

  // The two validating calls in parseDeploymentConfig discard their result - they exist only to
  // throw - which is precisely the shape that can be deleted without anything noticing. Proven on
  // 2026-09-29 by deleting both: all 25 tests here and in deploy-production stayed green. The
  // structural `strings()` check above them only proves the value is an array of strings, so
  // without these the reviewed config is the last gate that would have caught a malformed
  // allowlist, and it would not catch it.
  describe('the admission allowlist is validated, not merely shaped', () => {
    it('rejects a CIDR that is not one, which strings() alone would wave through', () => {
      expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, allowedCidrs: ['not-a-cidr'] } })).toThrow();
      expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, allowedCidrs: ['198.51.100.0/99'] } })).toThrow();
    });

    it('rejects a wildcard origin, the exact thing P1 removed from browser CORS', () => {
      // ADR-0009/P1 replaced wildcard CORS with an explicit allowedOrigins list. A wildcard
      // reaching a reviewed production config would put it straight back.
      expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, allowedOrigins: ['*'] } })).toThrow();
      expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, allowedOrigins: ['https://*.example.com'] } })).toThrow();
    });

    it('rejects an origin carrying a path or credentials, which are not origins', () => {
      expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, allowedOrigins: ['https://x.example.com/admin'] } })).toThrow();
      expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, allowedOrigins: ['https://user:pass@x.example.com'] } })).toThrow();
    });

    it('still accepts the real allowlist, so the guard is not simply refusing everything', () => {
      expect(() => parseDeploymentConfig(valid)).not.toThrow();
    });
  });

  // Models are configuration, but the data-residency rule is not: prompts carry retrieved document
  // text, so a model reached through a non-EU or global inference profile would move that text out
  // of the EU. `eu.` profiles keep it inside the EU geography.
  describe('model ARNs are configurable but must keep data in the EU', () => {
    it('rejects a global or US inference profile for generation', () => {
      for (const id of ['global.anthropic.claude-x', 'us.anthropic.claude-x']) {
        const modelArn = `arn:aws:bedrock:eu-west-1:123456789012:inference-profile/${id}`;
        expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, modelArn } })).toThrow(/EU/);
      }
    });

    it('accepts an optional answerability model and passes it to CDK', () => {
      const answerabilityModelArn = 'arn:aws:bedrock:eu-west-1:123456789012:inference-profile/eu.judge';
      const config = parseDeploymentConfig({ ...valid, context: { ...valid.context, answerabilityModelArn } });
      expect(contextArguments(config)).toContain(`answerabilityModelArn=${answerabilityModelArn}`);
    });

    it('omits the answerability model when unset, so the judge reuses the generation model', () => {
      expect(contextArguments(parseDeploymentConfig(valid)).join(' ')).not.toContain('answerabilityModelArn');
    });

    it('applies the same EU rule to the answerability model', () => {
      const answerabilityModelArn = 'arn:aws:bedrock:eu-west-1:123456789012:inference-profile/global.anthropic.judge';
      expect(() => parseDeploymentConfig({ ...valid, context: { ...valid.context, answerabilityModelArn } })).toThrow(/EU/);
    });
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
    // One problem keeps its bare message - no list preamble to read past.
    expect(() => assertDeployableProductionConfig(config)).not.toThrow('fields still need');
  });

  // The gate used to throw on the FIRST placeholder. The only command that reaches production is
  // GitLab-CI-only, so that cost one pipeline run per field name - six to learn a list the function
  // already had on its first call.
  describe('an unconfigured production config names every missing field at once', () => {
    const templateContext = {
      modelArn: 'arn:aws:bedrock:eu-west-1:000000000000:inference-profile/replace-me',
      allowedCidrs: ['203.0.113.0/24'],
      gitlabProjects: [],
      gitlabBaseUrl: 'https://gitlab.example.invalid/replace-me',
      confluenceSpaces: [],
      confluenceBaseUrl: 'https://example.atlassian.net',
      opsAlertEmail: 'replace-me@example.invalid',
    };
    const template = () =>
      parseDeploymentConfig({ ...valid, expectedAccountId: '000000000000', context: { ...valid.context, ...templateContext } });

    it('reports all six, so one CI run tells the operator the whole list', () => {
      let message = '';
      try { assertDeployableProductionConfig(template()); } catch (error) { message = (error as Error).message; }

      expect(message).toContain('6 fields still need destination facts');
      // Every field, each keeping the exact wording it had when it threw alone.
      expect(message).toContain('expectedAccountId is still the destination-account placeholder');
      expect(message).toContain('context.modelArn is still a placeholder');
      expect(message).toContain('context.allowedCidrs still contains the closed placeholder CIDR');
      expect(message).toContain('GitLab text-source scope is not configured');
      expect(message).toContain('Confluence text-source scope is not configured');
      expect(message).toContain('context.opsAlertEmail is still a placeholder');
    });

    it('counts down as fields are filled in, so the list is derived and not a fixed string', () => {
      const partly = parseDeploymentConfig({
        ...valid,
        expectedAccountId: valid.expectedAccountId, // real account supplied
        context: { ...valid.context, ...templateContext, modelArn: valid.context.modelArn, opsAlertEmail: 'ops@example.com' },
      });
      let message = '';
      try { assertDeployableProductionConfig(partly); } catch (error) { message = (error as Error).message; }

      expect(message).toContain('3 fields still need destination facts');
      expect(message).not.toContain('expectedAccountId');
      expect(message).not.toContain('context.modelArn');
      expect(message).not.toContain('opsAlertEmail');
      expect(message).toContain('GitLab text-source scope is not configured');
    });
  });
});
