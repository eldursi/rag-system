// Hybrid retrieval wiring (D-180): context `retrievalMode` reaches the query Lambda with the index ARN
// and the Knowledge Base's own embedding model; the query role may read only that index, and only in
// mode hybrid.
import { describe, it, expect } from 'vitest';
import { Stack } from 'aws-cdk-lib';
import { createProductionApp } from '../src/compose.js';
import { asDeployedEnv, grantCovers, policyStatements, queryLambdaEnv, synthStacks, type Statement } from './support/synth.js';

const CONTEXT: Record<string, unknown> = {
  modelArn: 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.anthropic.test',
  gitlabProjects: 'group/repo',
  gitlabBaseUrl: 'https://gitlab.example.test',
  confluenceSpaces: 'ENG',
  confluenceBaseUrl: 'https://example.atlassian.net',
};
const HYBRID = { retrievalMode: 'hybrid' };
const SEMANTIC = { retrievalMode: 'semantic' };

function synth(overrides: Record<string, unknown> = {}) {
  const { ingestion, retrieval, ingestionTemplate, retrievalTemplate: template } = synthStacks({ ...CONTEXT, ...overrides });
  return { ingestion, retrieval, ingestionTemplate, template, env: queryLambdaEnv(template), statements: policyStatements(template) };
}

const s3VectorsStatements = (statements: readonly Statement[]) =>
  statements.filter((s) => [s.Action].flat().some((a) => a.startsWith('s3vectors:')));

describe('hybrid retrieval wiring (D-180)', () => {
  const hybrid = synth(HYBRID);

  it('writes RETRIEVAL_MODE, VECTOR_INDEX_ARN and EMBEDDING_MODEL_ARN, and composes in mode hybrid', () => {
    expect(hybrid.env.RETRIEVAL_MODE).toBe('hybrid');
    expect(JSON.stringify(hybrid.env.VECTOR_INDEX_ARN)).toContain('IndexArn');
    expect(() => createProductionApp(asDeployedEnv(hybrid.env))).not.toThrow();
  });

  // The query embedding must come from the same model as the index embeddings.
  it('passes the embedding model ARN the Knowledge Base uses, not a second setting', () => {
    const kb = Object.values(hybrid.ingestionTemplate.findResources('AWS::Bedrock::KnowledgeBase'))[0]!;
    const kbEmbedding = (kb.Properties as { KnowledgeBaseConfiguration: { VectorKnowledgeBaseConfiguration: { EmbeddingModelArn: unknown } } })
      .KnowledgeBaseConfiguration.VectorKnowledgeBaseConfiguration.EmbeddingModelArn;
    expect(hybrid.env.EMBEDDING_MODEL_ARN).toEqual(kbEmbedding);
  });

  // The index ARN is a strong cross-stack export. If only mode hybrid imported it, a switch to
  // semantic would deploy RagIngestionStack first and fail to delete an export still in use.
  // So both ARNs are written in every mode; only RETRIEVAL_MODE and the grant depend on it.
  it('defaults to hybrid; semantic keeps the ARNs', () => {
    const plain = synth().env;
    expect(plain.RETRIEVAL_MODE).toBe('hybrid');
    const semantic = synth(SEMANTIC).env;
    expect(semantic.RETRIEVAL_MODE).toBe('semantic');
    for (const env of [plain, semantic]) {
      expect(JSON.stringify(env.VECTOR_INDEX_ARN)).toContain('IndexArn');
      expect(env.EMBEDDING_MODEL_ARN).toBeDefined();
    }
  });

  it('refuses an unknown retrievalMode at synth', () => {
    expect(() => synth({ retrievalMode: 'keyword' })).toThrow(/retrievalMode/);
  });

  // QueryVectors and GetVectors on the one index ARN, never a wildcard; mode hybrid only.
  it('grants s3vectors:QueryVectors and s3vectors:GetVectors on the index ARN only, only in mode hybrid', () => {
    const granted = s3VectorsStatements(hybrid.statements);
    expect(granted).toHaveLength(1);
    expect([granted[0]!.Action].flat().sort()).toEqual(['s3vectors:GetVectors', 's3vectors:QueryVectors']);
    const resources = [granted[0]!.Resource].flat();
    expect(resources).toHaveLength(1);
    expect(JSON.stringify(resources[0])).toContain('IndexArn');
    expect(JSON.stringify(resources[0])).not.toContain('*');
    expect(s3VectorsStatements(synth(SEMANTIC).statements)).toEqual([]);
  });

  // The query embedding is 1 InvokeModel on the KB's model (Titan Text Embeddings V2 in eu-west-1).
  // The EU foundation-model grant must cover it, or every hybrid request fails with AccessDenied.
  it('covers the KB embedding model with the existing bedrock:InvokeModel grant', () => {
    const embedding = JSON.stringify(Stack.of(hybrid.ingestion).resolve(hybrid.ingestion.embeddingModelArn));
    expect(embedding).toContain(':bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0');
    const model = 'arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0';
    const invoke = hybrid.statements.filter((s) => [s.Action].flat().includes('bedrock:InvokeModel'));
    expect(invoke.some((s) => [s.Resource].flat().some((r) => grantCovers(r, model)))).toBe(true);
  });
});

// D-180 step 4: the Converse path keeps follow-up conversations in its own table, 24 h per turn.
describe('the conversation table (D-180)', () => {
  it('has pk sessionId only, TTL on ttl, pay per request', () => {
    const { template } = synth();
    const tables = Object.values(template.findResources('AWS::DynamoDB::Table'))
      .filter((t) => JSON.stringify(t).includes('"sessionId"'));
    expect(tables).toHaveLength(1);
    const props = (tables[0] as any).Properties;
    expect(props.KeySchema).toEqual([{ AttributeName: 'sessionId', KeyType: 'HASH' }]);
    expect(props.TimeToLiveSpecification).toEqual({ AttributeName: 'ttl', Enabled: true });
    expect(props.BillingMode).toBe('PAY_PER_REQUEST');
  });

  it('reaches the query Lambda as CONVERSATION_TABLE_NAME, and the role may only GetItem and PutItem on it', () => {
    const { env, statements, retrieval, template } = synth();
    const tableId = Object.entries(template.findResources('AWS::DynamoDB::Table')).find(([, t]) => JSON.stringify(t).includes('"sessionId"'))![0];
    expect(Stack.of(retrieval).resolve(env.CONVERSATION_TABLE_NAME)).toEqual({ Ref: tableId });
    const onTable = statements.filter((s) => JSON.stringify(s.Resource).includes(tableId));
    expect(onTable.flatMap((s) => [s.Action].flat()).sort()).toEqual(['dynamodb:GetItem', 'dynamodb:PutItem']);
  });

  it('composes the conversation store and the rewrite model on the Converse path', () => {
    const { env } = synth();
    const app = createProductionApp({ ...asDeployedEnv(env), NON_ANSWER_CHECK_MODEL_ARN: 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.cheap' } as NodeJS.ProcessEnv);
    const config = (app.router as unknown as { deps: { generation: { config: { conversations?: unknown; rewriteModelArn?: string } } } }).deps.generation.config;
    expect(config.conversations).toBeDefined();
    expect(config.rewriteModelArn).toBe('arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.cheap');
  });
});

// With no retrievalMode or reranker set, the query role must still be able to run hybrid.
describe('the default deploy can run hybrid search', () => {
  it('grants s3vectors:QueryVectors and GetVectors on the index with no context at all', () => {
    const { env, statements } = synth();
    expect(env.RETRIEVAL_MODE).toBe('hybrid');
    const grant = statements.filter((s) => [s.Action].flat().includes('s3vectors:QueryVectors'));
    expect(grant).toHaveLength(1);
    expect([grant[0]!.Action].flat().sort()).toEqual(['s3vectors:GetVectors', 's3vectors:QueryVectors']);
    expect(JSON.stringify(grant[0]!.Resource)).toContain('IndexArn');
  });
});
