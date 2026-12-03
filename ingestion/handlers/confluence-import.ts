// Lambda entry point of the Confluence importer: the wiring file that wires the Confluence adapter. Each call
// runs in `run-import.ts`.
import { bundleDir } from '../aws/allowlist.js';
import { S3ObjectStore } from '../aws/s3-object-store.js';
import { readConfluenceCredentials } from '../aws/secrets.js';
import { ConfluenceAdapter } from '../core/confluence-adapter.js';
import type { ImportEvent, LambdaCall } from '../core/import-worker.js';
import { confluenceConfig } from './config.js';
import { createConfluenceSource } from './http-sources.js';
import { runImport, type BuildWiring } from './run-import.js';

export const buildConfluence: BuildWiring = async ({ env, s3, secrets, retry }) => {
  const config = confluenceConfig(env, bundleDir(env));
  const { email, token } = await readConfluenceCredentials(secrets, config.confluenceSecretArn);
  const source = createConfluenceSource({ baseUrl: config.confluenceBaseUrl, email, apiToken: token, spaces: config.spaces, retry });
  return { adapter: new ConfluenceAdapter(source) as never, store: new S3ObjectStore(s3, config.s3Bucket) };
};

export const handler = (event: ImportEvent, context: LambdaCall) => runImport(event, context, process.env, buildConfluence);
