// No credential may reach a commit.
//
// `docs/manual-cdk-deployment.md:53` states the rule — "Never put credentials, tokens, or
// passwords in `deployment/production.json`, CDK context, shell history, Git, or a CI artifact" —
// and nothing enforced the Git half of it. This session found six places across four documents
// instructing an operator to pass a live token as `--secret-string '{"token":"..."}'`, so the
// distance from "documented wrongly" to "pasted into a file and committed" was short.
//
// A committed credential is the failure this repository is least able to recover from: it is
// silent, it survives deletion in the object store, and by the time anyone notices the token has
// been valid for weeks. That makes it worth a standing check rather than a one-off scan — this
// file is the scan, run every time.
//
// Scoped to TRACKED files, because that is exactly the set that reaches a push: `git ls-files`
// honours .gitignore, so a developer's local `.env` or `deployment-review.json` is correctly out
// of scope while anything staged for commit is in.
//
// The patterns are tuned against this repository's real content, not copied from a generic list.
// The docs legitimately contain placeholders — `glpat-xxxx`, `glpat-xxxxxxxx` — and every pattern
// below requires enough entropy that those cannot match. A scan of all 221 commits and 440 tracked
// files returned zero when this was written; the tuning is what makes that a meaningful zero
// rather than a disabled check.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from './support/live-docs.js';

/** Credential shapes, each requiring more length than any placeholder in this repo uses. */
const CREDENTIALS: ReadonlyArray<readonly [string, RegExp]> = [
  ['GitLab personal access token', /glpat-[A-Za-z0-9_-]{20,}/],
  ['AWS access key id', /\bAKIA[0-9A-Z]{16}\b/],
  ['AWS secret access key', /aws_secret_access_key\s*[=:]\s*["']?[A-Za-z0-9/+=]{40}/i],
  ['Atlassian API token', /\bATATT[A-Za-z0-9_=-]{20,}/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}/],
  ['private key block', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
];

function trackedFiles(): string[] {
  // git ls-files IS the definition of "would be pushed" - it honours .gitignore, so a local .env
  // is out of scope and anything staged is in.
  return execFileSync('git', ['ls-files'], { cwd: repoPath('.'), encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
}

const FILES = trackedFiles();

describe('no tracked file carries a credential', () => {
  it('finds tracked files to scan', () => {
    // A scan over nothing passes trivially, and this check exists to notice exactly that class of
    // silence elsewhere - so it must not commit the same sin.
    expect(FILES.length).toBeGreaterThan(100);
  });

  it.each(CREDENTIALS)('contains no %s', (_label, pattern) => {
    const hits: string[] = [];
    for (const file of FILES) {
      let text: string;
      try {
        text = readFileSync(join(repoPath('.'), file), 'utf8');
      } catch {
        continue; // binary or unreadable; a credential in one is not the realistic case
      }
      const m = pattern.exec(text);
      // Report the file and the shape, never the value - a failing test must not print the secret
      // into CI logs, which is where it would then live forever.
      if (m) hits.push(`${file} (${m[0].length} chars)`);
    }
    expect(
      hits,
      'Rotate it first, then remove it. Deleting the line is not enough: the value stays in the ' +
        'object store and in every clone that already fetched it.',
    ).toEqual([]);
  });
});
