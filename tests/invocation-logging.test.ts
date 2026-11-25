// D-153: Bedrock model invocation logging, opt-in by context `invocationLogging=on` (owner,
// 2026-11-25; Generative AI Lens GENOPS02-BP02). The setting is 1 per account and Region, so it is
// off by default. The logs hold every prompt and answer before the guardrail masks them, so the log
// group is KMS-encrypted, kept 30 days (D-26) and masks personal data on read (AWS Security Blog,
// "Implementing least privilege access for Amazon Bedrock").
import { describe, it, expect } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../infra/retrieval-stack.js';

const LOG_GROUP = '/rag/bedrock-invocations';

function retrieval(context: Record<string, unknown>): Template {
  const app = new App({ context });
  return Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
}

describe('Bedrock model invocation logging (D-153)', () => {
  it('is off unless the context turns it on', () => {
    const t = retrieval({});
    t.resourcePropertiesCountIs('AWS::Logs::LogGroup', { LogGroupName: LOG_GROUP }, 0);
    expect(JSON.stringify(t.findResources('Custom::AWS'))).not.toContain('PutModelInvocationLoggingConfiguration');
  });

  it('rejects a value that is not on or off', () => {
    expect(() => retrieval({ invocationLogging: 'yes' })).toThrow(/invocationLogging context must be on or off/);
  });

  describe('when on', () => {
    const t = retrieval({ invocationLogging: 'on' });

    it('writes to a KMS-encrypted log group kept 30 days, with a data protection policy', () => {
      t.hasResourceProperties('AWS::Logs::LogGroup', {
        LogGroupName: LOG_GROUP,
        RetentionInDays: 30,
        KmsKeyId: Match.anyValue(),
        DataProtectionPolicy: Match.objectLike({
          Statement: Match.arrayWith([
            Match.objectLike({ Operation: Match.objectLike({ Deidentify: Match.anyValue() }) }),
          ]),
        }),
      });
      t.hasResourceProperties('AWS::KMS::Key', { EnableKeyRotation: true });
    });

    it('lets only this account\'s Bedrock assume the delivery role', () => {
      t.hasResourceProperties('AWS::IAM::Role', {
        AssumeRolePolicyDocument: Match.objectLike({
          Statement: Match.arrayWith([Match.objectLike({
            Principal: { Service: 'bedrock.amazonaws.com' },
            Condition: Match.objectLike({
              StringEquals: { 'aws:SourceAccount': Match.anyValue() },
              ArnLike: { 'aws:SourceArn': Match.anyValue() },
            }),
          })]),
        }),
      });
    });

    it('sets the configuration with text delivery on, and removes it when the stack goes', () => {
      const custom = JSON.stringify(t.findResources('Custom::AWS'));
      expect(custom).toContain('PutModelInvocationLoggingConfiguration');
      expect(custom).toContain('textDataDeliveryEnabled');
      expect(custom).toContain('DeleteModelInvocationLoggingConfiguration');
      expect(custom).toContain(LOG_GROUP);
    });
  });
});
