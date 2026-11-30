// Retrieval A/B, semantic vs hybrid (D-180, plan Gate A). Run by hand against dev:
//   KNOWLEDGE_BASE_ID=... VECTOR_INDEX_ARN=... EMBEDDING_MODEL_ARN=... \
//     pnpm exec tsx scripts/retrieval-ab.ts [report.md]
// For every evaluation case with an `expectSource`, it runs the 2 retrievers the query Lambda uses and
// reports the rank of the expected page: recall@1, @5 and @12 per category, and each miss. It calls
// Retrieve, InvokeModel and QueryVectors only: no /query, so it spends no daily-cap units.
import { readFileSync, writeFileSync } from 'node:fs';
import { makeBedrockAgentRuntimeClient, makeBedrockRuntimeClient } from '../src/implementations/bedrock/client.js';
import { semanticRetriever, type Retriever } from '../src/implementations/bedrock/knowledge-base-retrieval.js';
import { hybridRetriever } from '../src/implementations/s3vectors/hybrid-retrieval.js';
import { makeS3VectorsClient } from '../src/implementations/s3vectors/client.js';
import { citesSource } from '../eval/live-runner.mjs';

interface Case { id: string; category: string; query: string; expectSource?: string }

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`set ${name}`);
  return value;
}

// The rank (1-based) of the first passage whose link cites the expected source (`citesSource`, the
// live eval's rule), or undefined.
export function rankOf(links: readonly (string | undefined)[], expectSource: string): number | undefined {
  const i = links.findIndex((link) => citesSource(link, expectSource));
  return i === -1 ? undefined : i + 1;
}

const K = [1, 5, 12] as const;

export function summarise(rows: readonly { category: string; semantic?: number; hybrid?: number }[]): string[] {
  const lines = ['| category | cases | semantic @1 / @5 / @12 | hybrid @1 / @5 / @12 |', '|---|---|---|---|'];
  const categories = [...new Set(rows.map((r) => r.category)), 'all'];
  for (const category of categories) {
    const set = category === 'all' ? rows : rows.filter((r) => r.category === category);
    const recall = (pick: (r: (typeof rows)[number]) => number | undefined) =>
      K.map((k) => `${set.filter((r) => (pick(r) ?? Infinity) <= k).length}`).join(' / ');
    lines.push(`| ${category} | ${set.length} | ${recall((r) => r.semantic)} | ${recall((r) => r.hybrid)} |`);
  }
  return lines;
}

async function main(): Promise<void> {
  const settings = { numberOfResults: 12, suppressDeprecated: true };
  const semantic: Retriever = semanticRetriever(makeBedrockAgentRuntimeClient(), { knowledgeBaseId: env('KNOWLEDGE_BASE_ID'), ...settings });
  const hybrid: Retriever = hybridRetriever(makeBedrockRuntimeClient(), makeS3VectorsClient(), {
    indexArn: env('VECTOR_INDEX_ARN'), embeddingModelArn: env('EMBEDDING_MODEL_ARN'), ...settings,
  });
  const cases = (JSON.parse(readFileSync('eval/evaluation_set.json', 'utf8')) as { cases: Case[] }).cases.filter((c) => c.expectSource);
  const rows: { id: string; category: string; semantic?: number; hybrid?: number; fallback?: boolean }[] = [];
  for (const c of cases) {
    const [s, h] = await Promise.all([semantic({ text: c.query }), hybrid({ text: c.query })]);
    if (!s.ok) throw new Error(`${c.id} semantic: ${s.error.kind} ${s.error.message}`);
    if (!h.ok) throw new Error(`${c.id} hybrid: ${h.error.kind} ${h.error.message}`);
    rows.push({
      id: c.id, category: c.category,
      semantic: rankOf(s.value.passages.map((p) => p.sourceUri), c.expectSource!),
      hybrid: rankOf(h.value.passages.map((p) => p.sourceUri), c.expectSource!),
      ...(h.value.fallback ? { fallback: true } : {}),
    });
  }
  const fallbacks = rows.filter((r) => r.fallback).length;
  const report = [
    `# Retrieval A/B, semantic vs hybrid (${new Date().toISOString().slice(0, 10)})`, '',
    `${rows.length} evaluation cases with an expected source; top-k 12; deprecated pages filtered.`,
    fallbacks ? `**${fallbacks} hybrid queries fell back to vector-only (full-text field not ACTIVE): this run does not measure hybrid.**` : 'No hybrid query fell back.',
    '', 'Cases whose expected page is in the top k:', '', ...summarise(rows), '',
    '| case | category | semantic rank | hybrid rank |', '|---|---|---|---|',
    ...rows.map((r) => `| ${r.id} | ${r.category} | ${r.semantic ?? 'miss'} | ${r.hybrid ?? 'miss'} |`),
  ].join('\n');
  console.log(report);
  if (process.argv[2]) writeFileSync(process.argv[2], `${report}\n`);
}

if (process.argv[1]?.endsWith('retrieval-ab.ts')) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  });
}
