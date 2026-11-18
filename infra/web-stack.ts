// Static-hosting stack: RagDocsStack publishes the built MkDocs site. A thin wrapper over
// StaticSiteConstruct (private S3 + CloudFront/OAC). It is added only by `--context docsStack=true`
// (D-51); a flag with no `site/` build fails synth, and a build folder alone changes nothing.
// The CloudFront chat app (RagWebStack) was removed (ticket 20, D-51).
// Region eu-west-1 (AGENTS.md rule 1) - CloudFront itself is global-edge, the stack resources are regional.
import { App, Stack, RemovalPolicy, type StackProps } from 'aws-cdk-lib';
import type { Construct } from 'constructs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StaticSiteConstruct } from './constructs/static-site-construct.js';
import { ENV } from './config.js';
import { assertEuWest1 } from './region.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DOCS_SITE_PATH = join(HERE, '..', 'site'); // MkDocs build output (`mkdocs build`)

interface StaticStackProps extends StackProps {
  readonly sourcePath: string;
  readonly isProd: boolean;
}

class StaticSiteStack extends Stack {
  constructor(scope: Construct, id: string, props: StaticStackProps) {
    super(scope, id, props);
    assertEuWest1(this);
    new StaticSiteConstruct(this, 'Site', {
      sourcePath: props.sourcePath,
      removalPolicy: props.isProd ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
  }
}

// Publish the MkDocs site (multi-page HTML). Build it first: `mkdocs build`.
export function buildDocsStack(app: App, isProd: boolean): StaticSiteStack {
  return new StaticSiteStack(app, 'RagDocsStack', {
    env: ENV,
    terminationProtection: isProd,
    sourcePath: DOCS_SITE_PATH,
    isProd,
  });
}
