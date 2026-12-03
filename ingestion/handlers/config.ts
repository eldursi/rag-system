// The importers' configuration, read from the environment the handler passes in. A missing required
// variable or allowlist file fails at cold start, not mid-run. `AWS_REGION` is read by `run-import.ts`.
import { loadAllowlist } from '../aws/allowlist.js';
import { required, type Env } from '../core/config.js';

// Written at synth time into the deployment package (infra/constructs/source-import-construct.ts).
export const ALLOWED_PROJECTS_FILE = 'allowed-projects.json';
export const ALLOWED_SPACES_FILE = 'allowed-spaces.json';

export interface GitLabConfig {
  readonly s3Bucket: string;
  readonly gitlabBaseUrl: string;
  readonly gitlabTokenSecretArn: string;
  /**
   * ADR-0010: ONLY these employee-readable, configured projects are ingested. An empty list is a hard
   * error: there is no default of "all projects" (that would risk indexing restricted repos).
   */
  readonly allowedProjects: readonly string[];
}

export function gitlabConfig(env: Env, bundleDir: string): GitLabConfig {
  // A missing, empty or malformed list file throws here (`loadAllowlist`), never a wide crawl.
  const allowedProjects = loadAllowlist(ALLOWED_PROJECTS_FILE, bundleDir);
  return {
    s3Bucket: required('S3_BUCKET', env),
    gitlabBaseUrl: env.GITLAB_BASE_URL || 'https://gitlab.com',
    gitlabTokenSecretArn: required('GITLAB_TOKEN_SECRET_ARN', env),
    allowedProjects,
  };
}

export interface ConfluenceConfig {
  readonly s3Bucket: string;
  /**
   * The site (`https://<site>.atlassian.net`, email + API token) or the API gateway
   * (`https://api.atlassian.com/ex/confluence/<cloudId>`, scoped token).
   */
  readonly confluenceBaseUrl: string;
  readonly confluenceSecretArn: string;
  /** ADR-0010: ONLY these employee-readable spaces, configured for import, are imported. */
  readonly spaces: readonly string[];
}

export function confluenceConfig(env: Env, bundleDir: string): ConfluenceConfig {
  return {
    s3Bucket: required('S3_BUCKET', env),
    confluenceBaseUrl: required('CONFLUENCE_BASE_URL', env),
    confluenceSecretArn: required('CONFLUENCE_SECRET_ARN', env),
    spaces: loadAllowlist(ALLOWED_SPACES_FILE, bundleDir),
  };
}
