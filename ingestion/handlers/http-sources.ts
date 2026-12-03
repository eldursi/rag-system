// The 1 place that names the HTTP clients of `ingestion/sources`. The handlers build their source through
// these 2 functions, so the clients are wired here and nowhere else.
import type { ConfluenceSource } from '../core/confluence-source.js';
import type { GitLabSource } from '../core/gitlab-source.js';
import type { RetryPolicy } from '../core/retry.js';
import { ConfluenceHttpSource } from '../sources/confluence-client.js';
import { GitLabHttpSource } from '../sources/gitlab-client.js';

export interface GitLabSourceOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly allowedProjects: readonly string[];
  readonly retry: RetryPolicy;
}

export interface ConfluenceSourceOptions {
  readonly baseUrl: string;
  readonly email: string;
  readonly apiToken: string;
  readonly spaces: readonly string[];
  readonly retry: RetryPolicy;
}

export const createGitLabSource = (options: GitLabSourceOptions): GitLabSource => new GitLabHttpSource(options);

export const createConfluenceSource = (options: ConfluenceSourceOptions): ConfluenceSource => new ConfluenceHttpSource(options);
