// CDK app entry point. Synthesizes TWO stacks by default - the ADR-0016/0017 target split
// RagIngestionStack + RagRetrievalStack - and THREE when `--context docsStack=true` adds
// RagDocsStack (D-51). The legacy RagStack and its managed-KB custom resource were deleted (D-109).
// The `Rag*` prefix is load-bearing, not cosmetic: account 284455008985 is shared with
// project-agent, which runs a live `IngestionStack` (D-21, guarded by tests/stack-namespace.test.ts).
// Every stack is pinned to eu-west-1 (AGENTS.md rule 1); the region fitness test asserts it.
// Synth must not call AWS; deploy-time checks live in scripts/ (D-56).
import { App, Tags } from 'aws-cdk-lib';
import { buildIngestionStack } from './ingestion-stack.js';
import { buildRetrievalStack } from './retrieval-stack.js';
import { productionContextIsAllowed } from './production-deploy-guard.js';
import { buildDocsStack, DOCS_SITE_PATH } from './web-stack.js';
import { existsSync } from 'node:fs';
import { COST_TAG_KEY, COST_TAG_VALUE, parseBoolean } from './config.js';

function requireBuild(flag: string, path: string, how: string): void {
  if (!existsSync(path)) throw new Error(`--context ${flag}=true needs the built assets at ${path} (run ${how} first)`);
}

// Exported so the region fitness test can build the app without synthesising.
// `context` lets tests pass the flags that `cdk --context` would.
export function buildApp(context?: Record<string, unknown>): App {
  const app = new App({ context });
  // `--context env=prod` switches on production safety: RETAIN data/KB on stack replacement and
  // CloudFormation termination protection (so an accidental destroy can't wipe the corpus/KB).
  // Dev (default) stays DESTROY + auto-clean for cheap teardown.
  const isProd = productionContextIsAllowed(app.node.tryGetContext('env'));
  // Stamp every resource in every stack with the cost-allocation tag. This is what makes the daily
  // Budget in CostControlConstruct measure THIS project only - project-agent shares the account
  // (D-21), and an unfiltered budget would let its spend trip our kill-switch.
  Tags.of(app).add(COST_TAG_KEY, COST_TAG_VALUE);
  // Target engine (ADR-0016/0017): IngestionStack owns the evidence; RetrievalStack owns /query.
  const ingestion = buildIngestionStack(app, isProd);
  buildRetrievalStack(app, ingestion, isProd);

  // The published-docs stack is OPT-IN by an explicit context flag (D-51), never by the presence of a
  // build folder, so `cdk synth` is identical with or without `site/`. Build the site, then pass the
  // flag: `cdk deploy RagDocsStack --context docsStack=true`. There is no chat-app stack (ticket 20).
  if (parseBoolean(app.node.tryGetContext('docsStack'), false)) {
    requireBuild('docsStack', DOCS_SITE_PATH, 'mkdocs build');
    buildDocsStack(app, isProd);
  }
  return app;
}

// CDK entry point (cdk.json -> `pnpm exec tsx infra/app.ts`). Constructing the app is enough; the CDK
// CLI auto-synthesises on exit.
buildApp();
