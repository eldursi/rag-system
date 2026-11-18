// Static-hosting stacks (project-agent-style): RagDocsStack publishes the built MkDocs site;
// RagWebStack publishes the standalone chat SPA. Both are thin wrappers over StaticSiteConstruct
// (private S3 + CloudFront/OAC). They are added to the app ONLY when their pre-built asset directory
// exists (see app.ts) - so a plain `cdk synth` / CI run without built assets is unaffected; you build
// the assets first, then deploy these stacks.
//
// Region eu-west-1 (invariant #1) - CloudFront itself is global-edge, the stack resources are regional.
import { App, Stack, RemovalPolicy, Token, type StackProps } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StaticSiteConstruct } from './constructs/static-site-construct.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DOCS_SITE_PATH = join(HERE, '..', 'site'); // MkDocs build output (`mkdocs build`)
export const APP_DIST_PATH = join(HERE, '..', 'frontend', 'apps', 'standalone', 'dist'); // `vite build`

interface StaticStackProps extends StackProps {
  readonly sourcePath: string;
  readonly spaRewrite: boolean;
  readonly isProd: boolean;
}

class StaticSiteStack extends Stack {
  constructor(scope: Construct, id: string, props: StaticStackProps) {
    super(scope, id, props);
    if (!Token.isUnresolved(this.region) && this.region !== 'eu-west-1') {
      throw new Error(`${id} must deploy to eu-west-1 (invariant #1); got ${this.region}`);
    }
    new StaticSiteConstruct(this, 'Site', {
      sourcePath: props.sourcePath,
      spaRewrite: props.spaRewrite,
      removalPolicy: props.isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
  }
}

// Publish the MkDocs site (multi-page HTML - no SPA rewrite). Build it first: `mkdocs build`.
export function buildDocsStack(app: App, isProd: boolean): StaticSiteStack {
  return new StaticSiteStack(app, 'RagDocsStack', {
    env: { region: 'eu-west-1' },
    terminationProtection: isProd,
    sourcePath: DOCS_SITE_PATH,
    spaRewrite: false,
    isProd,
  });
}

// Publish the standalone chat SPA (Vite - SPA rewrite on). Build it first:
// `cd frontend && VITE_RAG_API_BASE_URL=<query-api-base> pnpm --filter standalone run build`.
export function buildWebStack(app: App, isProd: boolean): StaticSiteStack {
  return new StaticSiteStack(app, 'RagWebStack', {
    env: { region: 'eu-west-1' },
    terminationProtection: isProd,
    sourcePath: APP_DIST_PATH,
    spaRewrite: true,
    isProd,
  });
}
