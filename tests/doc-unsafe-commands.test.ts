// No document may hand a reader a command that is harmful to run.
//
// Every check here started as a real defect found in this repository, each one a case where the
// prose was right and the command beside it was wrong:
//
//   - docs/RUNBOOK.md deployed with `--require-approval never`, applying IAM and security-group
//     changes without showing them, on the page people follow under incident pressure;
//   - six places across four files passed a live token as `--secret-string '{"token":"..."}'`,
//     which writes it to shell history permanently and exposes it in `ps`;
//   - deployment/README.md showed `GITLAB_CI=true pnpm run deploy:production`, defeating the only
//     approval gate, three paragraphs above its own sentence saying deploy is blocked outside CI;
//   - the Backstage README told a host to install `"@internal/plugin-rag": "^0.1.0"` from a
//     registry the package is not published to, which gives a registry E404.
//
// These are pattern checks, not constant checks, and that is why they are no longer in
// `doc-drift.test.ts` — that file reads live values out of the source and asserts documents match
// them, which is a different job with a different failure mode.
//
// Each one is deliberately narrow, and writing them is what found the boundaries: `never` is
// correct in CI and for static-site stacks, prose that QUOTES a dangerous pattern in order to warn
// about it is not an instruction, and a version range becomes legitimate the day the plugin is
// published. Those exemptions are not leniency; they are the check being about the hazard rather
// than the substring.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { LIVE_DOCS, readDoc } from './support/live-docs.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('no document tells a HUMAN to skip the deploy approval prompt', () => {
  // `--require-approval never` applies IAM and security-group changes without showing them or
  // asking. docs/RUNBOOK.md had drifted to it for the two target stacks, in the one document people
  // follow under incident pressure - where a silent security change is worst - while the deploy guide,
  // scripts/deploy-dev.sh and package.json's `deploy` all use `any-change` (docs/12 did too; archived, D-110).
  //
  // The subject here is narrow on purpose, because `never` is CORRECT in two other places and
  // writing this guard is what surfaced them:
  //   - the static-site stack (RagDocsStack) has no IAM surface;
  //   - a CI job has no TTY to answer a prompt at all. scripts/deploy-production.ts passes `never`
  //     deliberately, because GitLab's protected manual job and the reviewed diff artifact ARE the
  //     approval gate. A CI example that used `any-change` would simply hang.
  //
  // So this catches one thing: a person at a terminal, told by a document to skip the prompt.
  it('pairs --require-approval never only with a static site or a CI job', () => {
    const offenders: string[] = [];
    for (const doc of LIVE_DOCS) {
      for (const line of readDoc(doc).split('\n')) {
        if (!line.includes('--require-approval never')) continue;
        if (line.trimStart().startsWith('>')) continue; // prose explaining WHY, not an instruction
        if (/RagDocsStack/.test(line)) continue; // no IAM surface
        if (/\bstage:|\bscript:/.test(line)) continue; // a CI pipeline definition, not a human
        offenders.push(`${doc}: ${line.trim().slice(0, 100)}`);
      }
    }
    expect(
      offenders,
      'Deploying RagIngestionStack/RagRetrievalStack must use --require-approval any-change, so ' +
        'IAM and security-group changes are shown before they are applied.',
    ).toEqual([]);
  });
});

describe('no document hands a live secret to the command line', () => {
  // `--secret-string '{"token":"glpat-..."}'` writes the token into shell history permanently and
  // exposes it in `ps` to every other user on the box while the call runs. docs/17 showed exactly
  // that, on the line AFTER telling the reader never to echo a token - and while
  // manual-cdk-deployment.md:53 states the rule it broke: never put a token in shell history.
  //
  // Narrow on purpose. It checks the flag's ARGUMENT, not the presence of a token-shaped string:
  // the same page documents `{"token":"glpat-xxxx"}` in a table describing the JSON SHAPE, which
  // is correct and must not trip this. Only `--secret-string` followed by something other than
  // `file://` is a person being told to type a secret.
  it('passes --secret-string a file:// reference, never an inline value', () => {
    const offenders: string[] = [];
    for (const doc of LIVE_DOCS) {
      for (const line of readDoc(doc).split('\n')) {
        // Blockquote prose quotes the bad pattern to warn about it - that is the warning, not
        // an instruction. Only command lines count.
        if (line.trimStart().startsWith('>')) continue;
        const m = line.match(/--secret-string\s+(\S+)/);
        if (!m) continue;
        if (m[1]!.startsWith('file://') || m[1]!.startsWith('"file://')) continue;
        offenders.push(`${doc}: ${line.trim().slice(0, 100)}`);
      }
    }
    expect(
      offenders,
      'Read the token with `read -rs` into a umask-077 file and pass file://<path>, so it never ' +
        'reaches shell history or the process table.',
    ).toEqual([]);
  });
});

describe('no document shows the production gate being defeated', () => {
  // `scripts/deploy-production.ts` refuses to run unless process.env.GITLAB_CI === 'true'. That
  // gate is what makes the rest of the path safe: the deploy runs `cdk deploy --require-approval
  // never` *because* GitLab's protected manual job is the approval gate. Prefix the command with
  // GITLAB_CI=true on a laptop and you get a production deploy with approval prompts disabled and
  // nothing approving it.
  //
  // deployment/README.md - the production contract itself - showed exactly that as a copy-pasteable
  // line, three paragraphs above its own sentence saying `deploy` is blocked outside GitLab CI.
  //
  // Prose ABOUT the variable is fine and deliberate: docs/deploy-dev-from-a-laptop.md explains
  // that the gate is a guard against accident rather than a lock, which readers need to know. Only
  // an assignment used as a command prefix is the problem.
  it('never prefixes a deploy command with GITLAB_CI=true', () => {
    const offenders: string[] = [];
    for (const doc of LIVE_DOCS) {
      for (const line of readDoc(doc).split('\n')) {
        if (!/GITLAB_CI\s*=\s*["']?true/.test(line)) continue;
        if (line.trimStart().startsWith('>')) continue; // a warning quoting the pattern
        if (!/\b(pnpm run deploy|deploy:production|cdk deploy|tsx scripts\/deploy)/.test(line)) continue;
        offenders.push(`${doc}: ${line.trim().slice(0, 100)}`);
      }
    }
    expect(
      offenders,
      'Setting GITLAB_CI yourself defeats the only approval gate, while the deploy still runs with ' +
        '--require-approval never. Show the command as the GitLab job runs it instead.',
    ).toEqual([]);
  });
});

describe('no document tells a host to install the plugin from a registry', () => {
  // @internal/plugin-rag is `"private": true` and published nowhere. Writing a version RANGE into
  // packages/app/package.json and installing it gives, verbatim (npm, the package manager of the day):
  //   npm error 404  The requested resource '@internal/plugin-rag@^0.1.0' could not be found
  // The install path is the packed tarball, and installing the tarball writes the dependency itself as
  // "file:internal-plugin-rag-0.1.0.tgz" — confirmed by running both, not by reading the docs.
  //
  // D-30's write-up records these instructions being corrected once already, because they
  // "advertised a registry version that does not exist". The PROSE was corrected; the jsonc block
  // showing `"^0.1.0"` was not, so the same defect survived inside the same file.
  //
  // A range becomes correct the day the package is published to an internal registry — so this
  // reads `private` from package.json rather than banning the string outright, and goes quiet on
  // its own when that day comes.
  it('shows a version range only if the package is publishable', () => {
    const pkg = JSON.parse(
      readFileSync(new URL('../frontend/packages/backstage-plugin-rag/package.json', import.meta.url), 'utf8'),
    ) as { private?: boolean; name: string };
    if (pkg.private !== true) return; // publishable: a range is legitimate

    const offenders: string[] = [];
    for (const doc of LIVE_DOCS) {
      for (const line of readDoc(doc).split('\n')) {
        if (!line.includes(pkg.name)) continue;
        if (line.trimStart().startsWith('>')) continue;
        // A range like "^0.1.0" or "~0.1.0" or a bare "0.1.0" as the dependency value.
        if (/["']\s*:\s*["'][\^~]?\d+\.\d+\.\d+["']/.test(line)) offenders.push(`${doc}: ${line.trim().slice(0, 90)}`);
      }
    }
    expect(
      offenders,
      `${pkg.name} is private and published nowhere; a version range gives a registry E404. Install the ` +
        'packed tarball, which writes "file:…" itself.',
    ).toEqual([]);
  });
});

// The same hazard, one file over: `package.json` is a document people read with `pnpm run`.
//
// It shipped `"destroy": "cdk destroy"` — no stack names — while every document that tells anyone
// to tear down writes `pnpm exec cdk destroy RagIngestionStack RagRetrievalStack --context env=dev`.
// A bare `cdk destroy` considers every stack the app synthesises. At the time that was five,
// including the legacy `RagStack` (deleted since, D-109) and the production pair. `pnpm run destroy` is also the
// shortest and most guessable spelling in the repo, which is precisely the wrong property for the
// one irreversible command. `"bootstrap": "cdk bootstrap"` had the same shape: every document pins
// `aws://<ACCOUNT_ID>/eu-west-1`, while the alias acts on whatever credentials happen to be active.
//
// Both were referenced by no document, no CI job and no other script, so removing them costs a
// reader nothing and sends them to the documented form.
describe('no package script offers a destructive CDK command without an explicit target', () => {
  it('never runs cdk destroy or bootstrap without naming what it acts on', () => {
    const scripts: Record<string, string> = JSON.parse(readFileSync('package.json', 'utf8')).scripts;
    const offenders = Object.entries(scripts)
      .filter(([, body]) => /\bcdk\s+(destroy|bootstrap)\b/.test(body))
      // A target is a named stack (Rag…), an aws:// bootstrap target, or an explicit --all the
      // author opted into. Anything else acts on the whole app, or on ambient credentials.
      .filter(([, body]) => !/(Rag[A-Za-z]*Stack|aws:\/\/|--all)/.test(body))
      .map(([name, body]) => `${name}: ${body}`);

    expect(
      offenders,
      'A bare `cdk destroy` targets every synthesised stack, and a bare `cdk bootstrap` targets ' +
        'whatever account is currently authenticated. Name the stacks, or the aws:// target, as ' +
        'every deploy document already does.',
    ).toEqual([]);
  });
});

// A procedure that writes a live token to disk must not be able to leave it stageable.
// `13_connecting_data_sources.md` is careful - umask 077, hidden input, `unset TOKEN`, and `rm -P`
// afterwards - but the `rm` only runs if the `put-secret-value` above it succeeded. An expired SSO
// session stops the shell with the token still sitting in the working directory, untracked. If it
// is also un-ignored, `git add -A` stages it.
//
// Derived rather than listed: the filenames come out of the document itself, so adding a new
// temp-credential file to that procedure fails here until .gitignore covers it too.
describe('every file the secrets procedure writes a token into is git-ignored', () => {
  const doc = readDoc('docs/13_connecting_data_sources.md');

  /** Files the doc redirects a token-bearing printf into (`printf '{"token":…}' > gl.json`). */
  function tokenFilesWrittenByTheDoc(): string[] {
    const names = [...doc.matchAll(/printf\s+'[^']*token[^']*'[^>]*>\s*(\S+)/g)].map((m) => m[1]!);
    // An empty result would make the assertion below vacuously true - the exact failure this
    // guard exists to prevent, so it is asserted.
    expect(names.length, 'no token-bearing redirect found - 13_connecting_data_sources.md changed shape').toBeGreaterThan(0);
    return [...new Set(names)];
  }

  it.each(tokenFilesWrittenByTheDoc())('%s is ignored by git', (file) => {
    // `git check-ignore` exits 0 only when a rule actually matches the path.
    const ignored = spawnSync('git', ['check-ignore', '-q', file], { cwd: REPO_ROOT }).status === 0;
    expect(
      ignored,
      `${file} holds a live credential mid-procedure and is NOT in .gitignore, so a failed ` +
        `put-secret-value leaves it stageable. Add it to .gitignore.`,
    ).toBe(true);
  });
});
