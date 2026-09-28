// The browser client parses the /query body by STRING KEY, across a workspace boundary.
//
// `rag-chat-core` is a separate TypeScript project: it reads `body.refused`, `body.citations` and
// the rest as untyped keys off `unknown`. Nothing type-checks those names against the server that
// produces them, so renaming a field in `handler.ts` compiles, passes the backend suite, and passes
// the frontend suite (which builds its own fixtures) - while the client silently falls back to its
// defaults for the field that vanished.
//
// `refused` is why this is worth a test rather than a comment. `toRagAnswer` defaults it to FALSE
// when absent, which is the unsafe direction for a system whose whole claim is that it refuses
// rather than guesses: a refusal would render as an ordinary answer. The default is defensible
// (the server's type requires the field) - but only while the two names agree, and that agreement
// is what nothing was checking.
//
// Derived from both sources, so it keeps working as fields are added. Subset, not equality: the
// server may ship a field this client does not read yet, but every field the client reads must
// exist on the server.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Field names declared by the /query response interfaces in the serving module. */
function serverResponseFields(): Set<string> {
  const src = readFileSync(join(REPO, 'src/modules/serving/handler.ts'), 'utf8');
  const names = new Set<string>();
  for (const iface of ['ResponseDiagnostics', 'AnswerBody', 'ErrorBody']) {
    const m = new RegExp(`export interface ${iface}[^{]*\\{([\\s\\S]*?)\\n\\}`).exec(src);
    expect(m, `interface ${iface} not found - handler.ts changed shape`).not.toBeNull();
    for (const f of m![1].matchAll(/^\s*readonly\s+(\w+)\s*[?:]/gm)) names.add(f[1]!);
  }
  expect(names.size, 'no response fields parsed out of handler.ts').toBeGreaterThan(5);
  return names;
}

/** Field names the browser client reads off the parsed body. */
function clientReadFields(): string[] {
  const src = readFileSync(join(REPO, 'frontend/packages/rag-chat-core/src/client.ts'), 'utf8');
  const names = [...new Set([...src.matchAll(/\bbody\.(\w+)/g)].map((m) => m[1]!))];
  expect(names.length, 'no `body.<field>` reads found - client.ts changed shape').toBeGreaterThan(5);
  return names.sort();
}

describe('the browser client and the serving response agree on field names', () => {
  it.each(clientReadFields())('server still sends `%s`', (field) => {
    expect(
      serverResponseFields().has(field),
      `rag-chat-core reads body.${field}, and no /query response interface in handler.ts declares ` +
        `it. Either the server renamed the field or the client is reading a stale one — the client ` +
        `will silently use its default, which for \`refused\` means showing a refusal as an answer.`,
    ).toBe(true);
  });
});
