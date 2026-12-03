// The values the 2 source clients return, from gitlab_import/models.py and confluence_import/models.py.
// `SourceDoc` (GitLab) and `ConfluencePage` live in core/, next to the code that turns them into documents.

/** The default branch of a project and its HEAD commit. */
export interface ProjectHead {
  readonly branch: string;
  readonly sha: string;
  readonly webUrl: string;
}

/** 1 file of a project tree, before it is read. */
export interface GitLabFile {
  readonly repo: string;
  readonly path: string;
  readonly blobId: string;
  readonly ref: string; // the default branch: the citation URL points at it
  readonly webUrl: string; // the project's web URL
  readonly commit: string; // the HEAD SHA the file is read at
}

/** 1 changed path of a compare. */
export interface Diff {
  readonly oldPath: string;
  readonly newPath: string;
  readonly renamedFile: boolean;
  readonly deletedFile: boolean;
}

/** 1 page of a space listing, without its body. */
export interface PageSummary {
  readonly space: string; // the configured space key whose listing reported the page
  readonly pageId: string;
  readonly version: number;
  readonly parentId: string; // "" for a page at the top of its space
  readonly title: string;
  readonly deprecated: boolean;
}
