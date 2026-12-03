// Source records for the ingestion core tests: the TypeScript twins of `gitlab_doc` and
// `confluence_page` in sources.py.
import type { ConfluencePage } from '../../core/confluence-content.js';
import type { Identifier, SourceDoc } from '../../core/gitlab-content.js';

export interface GitLabDocOptions {
  readonly repo?: string;
  readonly body?: string;
  readonly title?: string;
  readonly ids?: readonly Identifier[];
}

export function gitlabDoc(path = 'a.md', { repo = 'r', body = 'hello', title = 'A', ids = [] }: GitLabDocOptions = {}): SourceDoc {
  return { path, repo, commitSha: 'c1', content: body, url: `http://u/${path}`, title, identifiers: ids };
}

export interface ConfluencePageOptions {
  readonly space?: string;
  readonly version?: number;
  readonly parent?: string;
  readonly title?: string;
  readonly body?: string;
  readonly deprecated?: boolean;
  readonly updatedAt?: string;
}

export function confluencePage(
  pageId: number | string,
  { space = 'ENG', version = 1, parent = 'p0', title, body, deprecated = false, updatedAt = '' }: ConfluencePageOptions = {},
): ConfluencePage {
  const id = String(pageId);
  return {
    space,
    pageId: id,
    title: title ?? `Page ${id}`,
    version,
    url: `https://x.atlassian.net/wiki/spaces/${space}/pages/${id}`,
    bodyHtml: body ?? `<p>${id} v${version}</p>`,
    updatedAt,
    deprecated,
    parentId: parent,
  };
}
