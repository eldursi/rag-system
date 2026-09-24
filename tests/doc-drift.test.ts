// The code-grounded documents must state the numbers the code actually defines.
//
// `docs/system/architecture.md` opens by promising "every claim below was read out of a file in
// this repository". Nothing enforced that, and it stopped being true without anyone noticing.
//
// The sync cadence changed from once a day to twice (03:00 and 15:00 UTC) so that a single missed
// run could not close the 28-hour freshness gate. The code changed. Twenty-six live claims across
// the documentation did not, including `docs/RUNBOOK.md` telling on-call the sync "fires at 03:00
// UTC" while deciding whether a manual run would collide — there are two windows to avoid, and it
// named one. The deck said "nightly" fifteen times. A heartbeat alarm window was separately
// hard-coded at 26 hours from the same dead premise (D-40).
//
// So this is not a prose linter and not a spell-check: it reads the live constants out of the
// source and asserts the documents that claim to describe them are not contradicting them. The
// next person to change the cadence gets a red test naming the files to update, instead of a year
// of documentation quietly describing a system that no longer exists.
//
// Deliberately narrow. It guards the numbers with a safety or on-call consequence, not every
// number in the docs. Historical records — the decision log, ADRs, review evidence, handoffs and
// plans — are excluded on purpose: they record what WAS true, and rewriting them would destroy the
// account of how each mistake was made.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SYNC_SCHEDULE_HOURS_UTC,
  SYNC_MACHINE_TIMEOUT,
  FRESHNESS_ALARM_WINDOW_HOURS,
} from '../infra/constructs/sync-workflow-construct.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));

/** Records of what WAS true. Correcting these would erase the history of the mistake. */
const HISTORICAL = [
  'docs/decision-log.md',
  'docs/adr/',
  'review-evidence/',
  'docs/HANDOFF.md',
  'docs/NEXT_AGENT_HANDOFF.md',
  'docs/plans/',
  'docs/PROJECT-PLAN.md',
  '.fragments/',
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

const DOCS = liveMarkdown();
const read = (rel: string) => readFileSync(join(REPO, rel), 'utf8');

describe('the documentation states the sync cadence the code schedules', () => {
  it('finds documents to check (a guard that silently checks nothing is worse than none)', () => {
    // Without this, a broken walk would make every assertion below vacuously pass.
    expect(DOCS.length).toBeGreaterThan(20);
    expect(DOCS).toContain('docs/RUNBOOK.md');
    expect(DOCS).toContain('docs/system/architecture.md');
  });

  it('no live document calls the sync "nightly"', () => {
    // The word IS the drift: it encodes a once-a-day premise the schedule abandoned. Any new
    // occurrence means someone described the old system.
    const offenders = DOCS.filter((d) => /nightly/i.test(read(d)));
    expect(
      offenders,
      `The sync runs at ${SYNC_SCHEDULE_HOURS_UTC.map((h) => `${String(h).padStart(2, '0')}:00`).join(' and ')} UTC, ` +
        'not nightly. Update these, or add the file to HISTORICAL if it is a dated record.',
    ).toEqual([]);
  });

  it('every hour these documents attribute to the sync is one the code schedules', () => {
    // Catches the subtler half: dropping the word "nightly" while still naming a single 03:00 run.
    const scheduled = new Set(SYNC_SCHEDULE_HOURS_UTC.map((h) => String(h).padStart(2, '0')));
    // The per-exporter crons the workflow replaces are real, documented, and disabled while it owns
    // syncing — so they are legitimate to mention.
    const perExporter = new Set(['03', '04']);
    const wrong: string[] = [];
    for (const doc of DOCS) {
      for (const line of read(doc).split('\n')) {
        if (!/\bsync\b/i.test(line)) continue;
        for (const [, hh] of line.matchAll(/\b(\d{2}):00 UTC/g)) {
          if (!scheduled.has(hh) && !perExporter.has(hh)) wrong.push(`${doc}: "${line.trim().slice(0, 90)}"`);
        }
      }
    }
    expect(wrong, `Scheduled sync hours are ${[...scheduled].join(', ')} UTC`).toEqual([]);
  });
});

describe('the freshness numbers in the docs are the ones the code enforces', () => {
  // The three numbers are a chain, and the chain is the safety property: a missed run must leave
  // the watermark younger than the gate, and ops must be paged before the gate closes.
  const FRESHNESS_CEILING_HOURS = 28; // src/adapters/dynamo/dynamo-freshness-gate.ts

  it('the freshness gate constant is still the 28 hours the docs describe', () => {
    // Read from source rather than imported: the adapter pulls in the AWS SDK, and this file must
    // stay cheap. If someone changes the constant, this fails and points at the documents below.
    const gate = read('src/adapters/dynamo/dynamo-freshness-gate.ts');
    const m = gate.match(/DEFAULT_MAX_FRESHNESS_SECONDS\s*=\s*(\d+)\s*\*\s*60\s*\*\s*60/);
    expect(m, 'DEFAULT_MAX_FRESHNESS_SECONDS no longer matches the expected shape').not.toBeNull();
    expect(Number(m![1])).toBe(FRESHNESS_CEILING_HOURS);
  });

  it('one missed run still leaves the watermark inside the gate', () => {
    // The reason the cadence is twice daily. If this inverts, answering closes the same working
    // morning as a single bad run — which is exactly what the change was made to prevent.
    const gaps = SYNC_SCHEDULE_HOURS_UTC.map((h, i, a) => {
      const next = a[(i + 1) % a.length]!;
      return (next - h + 24) % 24;
    });
    const worstAfterOneMiss = Math.max(...gaps.map((g, i, a) => g + a[(i + 1) % a.length]!));
    expect(worstAfterOneMiss).toBeLessThan(FRESHNESS_CEILING_HOURS);
  });

  it('ops is paged before the gate closes, not after', () => {
    expect(FRESHNESS_ALARM_WINDOW_HOURS).toBeLessThan(FRESHNESS_CEILING_HOURS);
    expect(SYNC_MACHINE_TIMEOUT.toHours()).toBeLessThan(FRESHNESS_ALARM_WINDOW_HOURS);
  });
});

describe('no document tells a HUMAN to skip the deploy approval prompt', () => {
  // `--require-approval never` applies IAM and security-group changes without showing them or
  // asking. docs/RUNBOOK.md had drifted to it for the two target stacks, in the one document people
  // follow under incident pressure - where a silent security change is worst - while DEPLOY.md,
  // scripts/deploy-dev.sh, package.json's `deploy` and docs/12 all use `any-change`.
  //
  // The subject here is narrow on purpose, because `never` is CORRECT in two other places and
  // writing this guard is what surfaced them:
  //   - the static-site stacks (RagDocsStack / RagWebStack) have no IAM surface;
  //   - a CI job has no TTY to answer a prompt at all. scripts/deploy-production.ts passes `never`
  //     deliberately, because GitLab's protected manual job and the reviewed diff artifact ARE the
  //     approval gate. A CI example that used `any-change` would simply hang.
  //
  // So this catches one thing: a person at a terminal, told by a document to skip the prompt.
  it('pairs --require-approval never only with a static site or a CI job', () => {
    const offenders: string[] = [];
    for (const doc of DOCS) {
      for (const line of read(doc).split('\n')) {
        if (!line.includes('--require-approval never')) continue;
        if (line.trimStart().startsWith('>')) continue; // prose explaining WHY, not an instruction
        if (/RagDocsStack|RagWebStack/.test(line)) continue; // no IAM surface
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
    for (const doc of DOCS) {
      for (const line of read(doc).split('\n')) {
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
  // Prose ABOUT the variable is fine and deliberate: docs/deploy-to-a-new-aws-account.md explains
  // that the gate is a guard against accident rather than a lock, which readers need to know. Only
  // an assignment used as a command prefix is the problem.
  it('never prefixes a deploy command with GITLAB_CI=true', () => {
    const offenders: string[] = [];
    for (const doc of DOCS) {
      for (const line of read(doc).split('\n')) {
        if (!/GITLAB_CI\s*=\s*["']?true/.test(line)) continue;
        if (line.trimStart().startsWith('>')) continue; // a warning quoting the pattern
        if (!/\b(npm run deploy|deploy:production|cdk deploy|tsx scripts\/deploy)/.test(line)) continue;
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
  // packages/app/package.json and running npm install gives, verbatim:
  //   npm error 404  The requested resource '@internal/plugin-rag@^0.1.0' could not be found
  // The install path is the packed tarball, and `npm install <tgz>` writes the dependency itself as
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
    for (const doc of DOCS) {
      for (const line of read(doc).split('\n')) {
        if (!line.includes(pkg.name)) continue;
        if (line.trimStart().startsWith('>')) continue;
        // A range like "^0.1.0" or "~0.1.0" or a bare "0.1.0" as the dependency value.
        if (/["']\s*:\s*["'][\^~]?\d+\.\d+\.\d+["']/.test(line)) offenders.push(`${doc}: ${line.trim().slice(0, 90)}`);
      }
    }
    expect(
      offenders,
      `${pkg.name} is private and published nowhere; a version range gives npm E404. Install the ` +
        'packed tarball, which writes "file:…" itself.',
    ).toEqual([]);
  });
});

describe('the metadata cap the documents budget against is the binding one', () => {
  // Two real caps at different scopes. The raw S3 Vectors service allows 2 KB filterable / 50 keys;
  // a Bedrock Knowledge Base ON S3 Vectors binds tighter at 1 KB total / 35 keys, and an over-limit
  // sidecar fails the ingestion job. Five places — including the construct that creates the KB —
  // asserted the binding figure was the mistaken one, which errs toward claiming headroom the
  // architecture does not have (D-25 as amended 2026-09-24).
  it('no live document or source file calls the 1 KB / 35-key cap the wrong figure', () => {
    const files = [...DOCS, 'infra/constructs/s3-vectors-kb-construct.ts'];
    const offenders = files.filter((f) => /NOT the earlier\s*"?1\s?KB/i.test(read(f)));
    expect(
      offenders,
      '1 KB / 35 keys is the BINDING cap for a Bedrock KB on S3 Vectors; 2 KB / 50 is the raw service limit.',
    ).toEqual([]);
  });
});
