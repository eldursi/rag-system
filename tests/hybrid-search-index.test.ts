// Hybrid search (D-180): the S3 Vectors index makes the chunk text full-text searchable, and the
// one-way-door keys (D-22) stay exactly as they are.
import { describe, it, expect } from 'vitest';
import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';

describe('the vector index for hybrid search', () => {
  const ingestion = buildIngestionStack(new App(), false);
  const template = Template.fromStack(ingestion);
  const index = Object.values(template.findResources('AWS::S3Vectors::Index'))[0]!;
  const metadata = (index.Properties as { MetadataConfiguration: Record<string, unknown> }).MetadataConfiguration;

  // The CloudFormation update handler for TextSearchConfigurations fails in eu-west-1 with "security
  // token invalid" (dev, 2026-11-26, twice), and AWS documents only the SDK, CLI and console for an
  // existing index. So the index template must NOT carry the property (CloudFormation would retry
  // the failing update) and 1 custom resource makes the documented API call instead.
  it('leaves TextSearchConfigurations off the index template', () => {
    expect(metadata.TextSearchConfigurations).toBeUndefined();
  });

  it('turns on full-text search for AMAZON_BEDROCK_TEXT (default analyzer) with the documented S3 Vectors API call', () => {
    const calls = Object.values(template.findResources('Custom::AWS')).filter((r) => JSON.stringify(r).includes('updateMetadataConfiguration'));
    expect(calls).toHaveLength(1);
    // `Create` is a JSON string joined around the index ARN token (Fn::Join): read it unescaped.
    const text = JSON.stringify(Stack.of(ingestion).resolve((calls[0]!.Properties as { Create: unknown }).Create)).replace(/\\"/g, '"');
    expect(text).toContain('"service":"S3Vectors"');
    expect(text).toContain('"action":"updateMetadataConfiguration"');
    expect(text).toContain('"textSearchConfigurations":[{"metadataKey":"AMAZON_BEDROCK_TEXT"}]');
    expect(text).toContain('IndexArn');
    expect(text).not.toContain('"language"');
    // The field is 10 days old: the Lambda runtime's bundled SDK may drop it, so the latest SDK is installed.
    expect((calls[0]!.Properties as { InstallLatestAwsSdk?: unknown }).InstallLatestAwsSdk).toBe(true);
  });

  it('lets the custom resource call only UpdateMetadataConfiguration, only on this index', () => {
    const policies = JSON.stringify(Stack.of(ingestion).resolve(template.findResources('AWS::IAM::Policy')));
    const statement = JSON.parse(policies.match(/\{[^{}]*"Action":"s3vectors:UpdateMetadataConfiguration"[^{}]*\{[^{}]*\}[^{}]*\}/)![0]) as { Resource: unknown };
    expect(JSON.stringify(statement.Resource)).toContain('IndexArn');
    expect(policies).not.toContain('"s3vectors:*"');
  });

  it('keeps the non-filterable keys unchanged (a change replaces the index, D-22)', () => {
    expect(metadata.NonFilterableMetadataKeys).toEqual(['AMAZON_BEDROCK_TEXT', 'AMAZON_BEDROCK_METADATA', 'url', 'title', 'commit']);
  });

  it('exposes the index ARN and the embedding model ARN the Knowledge Base uses', () => {
    const resolve = (v: string) => Stack.of(ingestion).resolve(v);
    expect(JSON.stringify(resolve(ingestion.vectorIndexArn))).toContain('IndexArn');
    expect(JSON.stringify(resolve(ingestion.embeddingModelArn))).toContain('foundation-model/amazon.titan-embed-text-v2');
    const kb = Object.values(template.findResources('AWS::Bedrock::KnowledgeBase'))[0]!;
    const kbEmbedding = (kb.Properties as { KnowledgeBaseConfiguration: { VectorKnowledgeBaseConfiguration: { EmbeddingModelArn: unknown } } })
      .KnowledgeBaseConfiguration.VectorKnowledgeBaseConfiguration.EmbeddingModelArn;
    expect(resolve(ingestion.embeddingModelArn)).toEqual(kbEmbedding);
  });
});
