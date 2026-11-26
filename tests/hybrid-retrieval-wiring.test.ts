// Hybrid retrieval wiring (D-180): context `retrievalMode` reaches the query Lambda together with the
// index ARN and the Knowledge Base's own embedding model (Codex C2, C11), the query role may read only
// that index, and only on the Converse path. Synth-level; no AWS call.
import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../infra/retrieval-stack.js';
import { createProductionApp } from '../src/compose.js';

const CONTEXT: Record<string, unknown> = {
  modelArn: 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.anthropic.test',
  gitlabProjects: 'group/repo',
  gitlabBaseUrl: 'https://gitlab.example.test',
  confluenceSpaces: 'ENG',
  confluenceBaseUrl: 'https://example.atlassian.net',
};
const CONVERSE = { generationPath: 'converse' };
const HYBRID = { generationPath: 'converse', retrievalMode: 'hybrid' };
const RAG = { generationPath: 'retrieve-and-generate' }; // the rollback path (D-180)

type Statement = { Action: string | string[]; Resource: unknown };

function synth(overrides: Record<string, unknown> = {}) {
  const app = new App({ context: { ...CONTEXT, ...overrides } });
  const ingestion = buildIngestionStack(app, false);
  const retrieval = buildRetrievalStack(app, ingestion, false);
  const template = Template.fromStack(retrieval);
  const fns = Object.values(template.findResources('AWS::Lambda::Function')).filter(
    (fn) => (fn as any).Properties?.Environment?.Variables?.KNOWLEDGE_BASE_ID !== undefined,
  );
  expect(fns, 'exactly one query Lambda').toHaveLength(1);
  const env = (fns[0] as any).Properties.Environment.Variables as Record<string, unknown>;
  const statements = Object.values(template.findResources('AWS::IAM::Policy'))
    .flatMap((p) => p.Properties.PolicyDocument.Statement as Statement[]);
  return { ingestion, retrieval, template, env, statements };
}

// Unresolved CloudFormation values become placeholders: compose checks presence, not values.
function asDeployedEnv(vars: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = { LAMBDA_TASK_ROOT: join(import.meta.dirname, '..', 'infra', 'prompts') };
  for (const [name, value] of Object.entries(vars)) out[name] = typeof value === 'string' ? value : `resolved-at-deploy-${name}`;
  return out;
}

const s3VectorsStatements = (statements: readonly Statement[]) =>
  statements.filter((s) => [s.Action].flat().some((a) => a.startsWith('s3vectors:')));

describe('hybrid retrieval wiring (D-180)', () => {
  const hybrid = synth(HYBRID);

  it('writes RETRIEVAL_MODE, VECTOR_INDEX_ARN and EMBEDDING_MODEL_ARN on the Converse path, and composes in mode hybrid', () => {
    expect(hybrid.env.RETRIEVAL_MODE).toBe('hybrid');
    expect(JSON.stringify(hybrid.env.VECTOR_INDEX_ARN)).toContain('IndexArn');
    expect(() => createProductionApp(asDeployedEnv(hybrid.env))).not.toThrow();
  });

  // C2: the query embedding must come from the same model as the index embeddings.
  it('passes the embedding model ARN the Knowledge Base uses, not a second setting', () => {
    const kb = Object.values(Template.fromStack(hybrid.ingestion).findResources('AWS::Bedrock::KnowledgeBase'))[0]!;
    const kbEmbedding = (kb.Properties as { KnowledgeBaseConfiguration: { VectorKnowledgeBaseConfiguration: { EmbeddingModelArn: unknown } } })
      .KnowledgeBaseConfiguration.VectorKnowledgeBaseConfiguration.EmbeddingModelArn;
    expect(hybrid.env.EMBEDDING_MODEL_ARN).toEqual(kbEmbedding);
  });

  // The index ARN is a strong cross-stack export. If only the Converse path imported it, the rollback to
  // RetrieveAndGenerate would deploy RagIngestionStack first and fail to delete an export still in use.
  // So both ARNs are written on every path; only RETRIEVAL_MODE (and the grant) depend on the path.
  it('defaults to hybrid on the Converse path; RetrieveAndGenerate keeps the ARNs but states no mode', () => {
    const converse = synth(CONVERSE).env;
    expect(converse.RETRIEVAL_MODE).toBe('hybrid');
    const plain = synth(RAG).env;
    expect(plain.RETRIEVAL_MODE).toBeUndefined();
    for (const env of [converse, plain]) {
      expect(JSON.stringify(env.VECTOR_INDEX_ARN)).toContain('IndexArn');
      expect(env.EMBEDDING_MODEL_ARN).toBeDefined();
    }
  });

  it('refuses an unknown retrievalMode, and hybrid without the Converse path, at synth', () => {
    expect(() => synth({ ...CONVERSE, retrievalMode: 'keyword' })).toThrow(/retrievalMode/);
    expect(() => synth({ ...RAG, retrievalMode: 'hybrid' })).toThrow(/retrievalMode.*converse/);
  });

  // C11: QueryVectors and GetVectors on the one index ARN, never a wildcard; Converse path only.
  it('grants s3vectors:QueryVectors and s3vectors:GetVectors on the index ARN only, only on the Converse path', () => {
    const granted = s3VectorsStatements(hybrid.statements);
    expect(granted).toHaveLength(1);
    expect([granted[0]!.Action].flat().sort()).toEqual(['s3vectors:GetVectors', 's3vectors:QueryVectors']);
    const resources = [granted[0]!.Resource].flat();
    expect(resources).toHaveLength(1);
    expect(JSON.stringify(resources[0])).toContain('IndexArn');
    expect(JSON.stringify(resources[0])).not.toContain('*');
    expect(s3VectorsStatements(synth(RAG).statements)).toEqual([]);
  });

  // The query embedding is 1 InvokeModel on the KB's model (Titan Text Embeddings V2 in eu-west-1).
  // The EU foundation-model grant must cover it, or every hybrid request fails with AccessDenied.
  it('covers the KB embedding model with the existing bedrock:InvokeModel grant', () => {
    const embedding = JSON.stringify(Stack.of(hybrid.ingestion).resolve(hybrid.ingestion.embeddingModelArn));
    expect(embedding).toContain(':bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0');
    const model = 'arn:aws:bedrock:eu-west-1::foundation-model/amazon.titan-embed-text-v2:0';
    const covers = (resource: unknown) => typeof resource === 'string'
      && new RegExp(`^${resource.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(model);
    const invoke = hybrid.statements.filter((s) => [s.Action].flat().includes('bedrock:InvokeModel'));
    expect(invoke.some((s) => [s.Resource].flat().some(covers))).toBe(true);
  });
});

// D-180 step 4: the Converse path keeps follow-up conversations in its own table, 24 h per turn.
describe('the conversation table (D-180)', () => {
  it('has pk sessionId only, TTL on ttl, pay per request', () => {
    const { template } = synth(CONVERSE);
    const tables = Object.values(template.findResources('AWS::DynamoDB::Table'))
      .filter((t) => JSON.stringify(t).includes('"sessionId"'));
    expect(tables).toHaveLength(1);
    const props = (tables[0] as any).Properties;
    expect(props.KeySchema).toEqual([{ AttributeName: 'sessionId', KeyType: 'HASH' }]);
    expect(props.TimeToLiveSpecification).toEqual({ AttributeName: 'ttl', Enabled: true });
    expect(props.BillingMode).toBe('PAY_PER_REQUEST');
  });

  it('reaches the query Lambda as CONVERSATION_TABLE_NAME, and the role may only GetItem and PutItem on it', () => {
    const { env, statements, retrieval, template } = synth(CONVERSE);
    const tableId = Object.entries(template.findResources('AWS::DynamoDB::Table')).find(([, t]) => JSON.stringify(t).includes('"sessionId"'))![0];
    expect(Stack.of(retrieval).resolve(env.CONVERSATION_TABLE_NAME)).toEqual({ Ref: tableId });
    const onTable = statements.filter((s) => JSON.stringify(s.Resource).includes(tableId));
    expect(onTable.flatMap((s) => [s.Action].flat()).sort()).toEqual(['dynamodb:GetItem', 'dynamodb:PutItem']);
  });

  it('composes the conversation store and the rewrite model on the Converse path', () => {
    const { env } = synth(CONVERSE);
    const app = createProductionApp({ ...asDeployedEnv(env), ANSWERABILITY_MODEL_ARN: 'arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.cheap' } as NodeJS.ProcessEnv);
    const config = (app.router as unknown as { deps: { generation: { config: { conversations?: unknown; rewriteModelArn?: string } } } }).deps.generation.config;
    expect(config.conversations).toBeDefined();
    expect(config.rewriteModelArn).toBe('arn:aws:bedrock:eu-west-1:111122223333:inference-profile/eu.cheap');
  });
});

// Review finding (D-180): the first default deploy lacked the grant because it sat inside the reranker
// check. With NO generationPath, retrievalMode or reranker set, the query role must still be able to run hybrid.
describe('the default deploy can run hybrid search', () => {
  it('grants s3vectors:QueryVectors and GetVectors on the index with no context at all', () => {
    const { env, statements } = synth();
    expect(env.GENERATION_PATH).toBe('converse');
    expect(env.RETRIEVAL_MODE).toBe('hybrid');
    const grant = statements.filter((s) => [s.Action].flat().includes('s3vectors:QueryVectors'));
    expect(grant).toHaveLength(1);
    expect([grant[0]!.Action].flat().sort()).toEqual(['s3vectors:GetVectors', 's3vectors:QueryVectors']);
    expect(JSON.stringify(grant[0]!.Resource)).toContain('IndexArn');
  });
});
