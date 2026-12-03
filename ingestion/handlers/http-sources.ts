// The 1 place that names the HTTP clients of `ingestion/sources`. The handlers build their source through
// these 2 functions, so the clients are wired here and nowhere else.
import type { ConfluenceScopeSource } from '../core/confluence-scope-adapter.js';
import type { GitLabScopeSource } from '../core/gitlab-scope-adapter.js';
import type { RetryPolicy } from '../core/retry.js';
import { ConfluenceHttpSource } from '../sources/confluence-client.js';
import { GitLabHttpSource } from '../sources/gitlab-client.js';

export interface GitLabSourceOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly allowedProjects: readonly string[];
  readonly retry: RetryPolicy;
  readonly fetch?: typeof fetch;
}

export interface ConfluenceSourceOptions {
  readonly baseUrl: string;
  readonly email: string;
  readonly apiToken: string;
  readonly spaces: readonly string[];
  readonly retry: RetryPolicy;
  readonly fetch?: typeof fetch;
}

export const createGitLabSource = (options: GitLabSourceOptions): GitLabScopeSource => new GitLabHttpSource(options);

export const createConfluenceSource = (options: ConfluenceSourceOptions): ConfluenceScopeSource => new ConfluenceHttpSource(options);
