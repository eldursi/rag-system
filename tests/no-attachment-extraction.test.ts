// Attachment capture and Bedrock Data Automation (BDA) extraction were deleted (D-71). The feature
// was never switched on. This guard keeps it deleted: re-adding it starts from a new ticket.
// Confluence page macros that render as an `[attachment: name]` placeholder are NOT part of it.
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { repoPath } from './support/live-docs.js';

const ROOTS = ['src', 'infra', 'tests', 'ingestion', 'contracts', 'eval', 'scripts', 'deployment'];
const SKIP = new Set(['node_modules', 'cdk.out', 'dist', 'build', '.git', '__pycache__', '.venv']);
const FORBIDDEN = new RegExp(
  [
    'attachment_extract',
    'attachment-extract',
    'AttachmentExtract',
    'captureAttachments',
    'capture_attachments',
    'CAPTURE_ATTACHMENTS',
    'confluence-attachments',
    'bda-output',
    'bdaProfile',
    '\\bBDA_',
    '\\bBDA\\b',
    'ConfluenceAttachment',
    'list_attachments',
    'download_attachment',
    'ATTACHMENT_PREFIX',
    'CAPTURED_MEDIA_TYPES',
    'attachments_written',
    'skipped_attachments',
  ].join('|'),
);

function* walk(dir: string): Generator<string> {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) {
    if (SKIP.has(n)) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(ts|tsx|mjs|js|py|json|txt|md|yml|yaml)$/.test(n)) yield p;
  }
}

describe('no attachment extraction', () => {
  it('leaves no attachment or BDA identifier in code, infra, tests or config', () => {
    const self = repoPath('tests/no-attachment-extraction.test.ts');
    const hits: string[] = [];
    for (const root of ROOTS) {
      for (const f of walk(repoPath(root))) {
        if (f === self) continue;
        readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
          if (FORBIDDEN.test(line)) hits.push(`${f}:${i + 1}`);
        });
      }
    }
    expect(hits).toEqual([]);
  });

  it('removes the attachment package and construct', () => {
    expect(existsSync(repoPath('ingestion/attachment_extract'))).toBe(false);
    expect(existsSync(repoPath('infra/constructs/attachment-extract-construct.ts'))).toBe(false);
  });
});
