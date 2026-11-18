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
  'docs/HANDOFF.md',
  'docs/NEXT_AGENT_HANDOFF.md',
  'docs/plans/',
  'docs/PROJECT-PLAN.md',
  // The long-form half of the board, split out on 2026-09-27. Same reason as the board itself:
  // every row is a dated record of what was found, so it quotes the wording of the day - including
  // a `nightly` the cadence change later made wrong. This file's own failure message names this fix.
  'docs/review-log.md',
  '.fragments/',
  // Archived 2026-11-18 (D-80): every file there is a dated record of how the system was.
  'docs/archive/',
  'docs/research/', // dated research notes quote sources as they were on the day (2026-11-18)
  // Planning and ticket history: written before the change, read as a record of the plan.
  'docs/03_build_plan.md',
  'docs/08_tickets.md',
  'docs/10_next_phase_vertical_slices.md',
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
      if (st.isSymbolicLink()) continue; // docs/DEPLOY.md is a symlink to the root file; count it once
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
