// The set of documents that describe the system as it is NOW.
//
// Shared by the two checks over documentation, which are different jobs and live in different
// files: `doc-drift.test.ts` (documents must state the numbers the code defines) and
// `doc-unsafe-commands.test.ts` (documents must not hand someone a dangerous command). Extracted
// because duplicating a directory walk is how the two would quietly stop covering the same set.
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('../..', import.meta.url));

/**
 * Records of what WAS true. Correcting these would erase the history of each mistake, so they are
 * excluded by path rather than by content.
 */
const HISTORICAL = [
  'docs/decision-log.md',
  'docs/adr/',
  'review-evidence/',
  'docs/plans/',
  // Archived 2026-11-18 (D-80): every file there is a dated record of how the system was.
  'docs/archive/',
  'docs/research/', // dated research notes quote sources as they were on the day (2026-11-18)
];

function liveMarkdown(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      // Skip every dot-directory: .git, .claude worktrees, and virtualenvs, which carry broken
      // symlinks that a stat() would follow and throw on. lstat() below does not follow them.
      if (entry.startsWith('.') || ['node_modules', 'cdk.out', 'site', 'dist'].includes(entry)) continue;
      const full = join(dir, entry);
      const st = lstatSync(full);
      if (st.isSymbolicLink()) continue; // a symlink points at a file the walk already counts (docs/DEPLOY.md was one until D-117)
      if (st.isDirectory()) walk(full);
      else if (entry.endsWith('.md')) {
        const rel = relative(REPO, full).split('\\').join('/');
        if (!HISTORICAL.some((h) => rel.startsWith(h))) out.push(rel);
      }
    }
  };
  walk(REPO);
  return out;
}

/** Every live (non-historical) markdown file in the repository, repo-relative. */
export const LIVE_DOCS = liveMarkdown();

/** Read a live document by its repo-relative path. */
export const readDoc = (rel: string): string => readFileSync(join(REPO, rel), 'utf8');

/** Resolve any repo-relative path (for reading source files a check is grounded in). */
export const repoPath = (rel: string): string => join(REPO, rel);
