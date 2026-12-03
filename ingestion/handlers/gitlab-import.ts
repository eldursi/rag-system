// Lambda entry point of the GitLab importer: the wiring file that wires the GitLab adapter. Each call runs
// in `run-import.ts`. Building the client has no network effect except reading the token secret.
import { bundleDir } from '../aws/allowlist.js';
import { S3ObjectStore } from '../aws/s3-object-store.js';
import { readGitLabToken } from '../aws/secrets.js';
import { GitLabAdapter } from '../core/gitlab-adapter.js';
import type { ImportEvent, LambdaCall } from '../core/import-worker.js';
import { gitlabConfig } from './config.js';
import { createGitLabSource } from './http-sources.js';
import { runImport, type BuildWiring } from './run-import.js';

export const buildGitLab: BuildWiring = async ({ env, s3, secrets, retry }) => {
  const config = gitlabConfig(env, bundleDir(env));
  const token = await readGitLabToken(secrets, config.gitlabTokenSecretArn);
  const source = createGitLabSource({ baseUrl: config.gitlabBaseUrl, token, allowedProjects: config.allowedProjects, retry });
  return { adapter: new GitLabAdapter(source) as never, store: new S3ObjectStore(s3, config.s3Bucket) };
};

export const handler = (event: ImportEvent, context: LambdaCall) => runImport(event, context, process.env, buildGitLab);
