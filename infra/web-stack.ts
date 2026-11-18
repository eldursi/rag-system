// Static-hosting stack (project-agent-style): RagDocsStack publishes the built MkDocs site. It is a thin
// wrapper over StaticSiteConstruct (private S3 + CloudFront/OAC), added to the app ONLY by
// `--context docsStack=true` (D-51, see app.ts) - so a plain `cdk synth` / CI run is unaffected; you
// build the site first, then deploy the stack. The CloudFront chat app (RagWebStack) was removed
// (ticket 20, D-51); the standalone Vite app is a local dev harness only.
//
// Region eu-west-1 (invariant #1) - CloudFront itself is global-edge, the stack resources are regional.
import { App, Stack, RemovalPolicy, Token, type StackProps } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StaticSiteConstruct } from './constructs/static-site-construct.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DOCS_SITE_PATH = join(HERE, '..', 'site'); // MkDocs build output (`mkdocs build`)

interface StaticStackProps extends StackProps {
  readonly sourcePath: string;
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
      removalPolicy: props.isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
  }
}

// Publish the MkDocs site (multi-page HTML). Build it first: `mkdocs build`.
export function buildDocsStack(app: App, isProd: boolean): StaticSiteStack {
  return new StaticSiteStack(app, 'RagDocsStack', {
    env: { region: 'eu-west-1' },
    terminationProtection: isProd,
    sourcePath: DOCS_SITE_PATH,
    isProd,
  });
}
