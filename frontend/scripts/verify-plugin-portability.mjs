#!/usr/bin/env node
// D-30 regression: the advertised Backstage deliverable must install into a Backstage checkout that
// has no access to this repository.
//
// The plugin depends on the shared packages `@rag/chat-core` and `@rag/chat-ui` (D-90) through
// `file:` paths. In THIS repo those siblings always exist, so typecheck, build and `pnpm pack --dry-run` all pass -
// and prove nothing about portability. A host installing the tarball alone gets a package whose
// emitted JavaScript imports a package npm cannot resolve.
//
// This check packs the real tarball, unpacks it somewhere outside the repository, and inspects
// what a host would actually receive: no unresolvable dependency specifiers, and no import of a
// shared package the tarball does not carry. It is deliberately offline and dependency-free -
// installing Backstage's whole tree would be slow, network-bound and no more conclusive.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const frontendDir = join(fileURLToPath(new URL('../packages/backstage-plugin-rag/', import.meta.url)));
const backendDir = join(fileURLToPath(new URL('../packages/backstage-plugin-rag-backend/', import.meta.url)));
const failures = [];
const note = (m) => console.log(`  ${m}`);

// Pack one plugin and inspect what a host would receive. `vendored` is true for the frontend
// plugin, which must also carry the shared packages; the backend plugin has none.
function checkPlugin(pluginDir, { vendored }) {
const work = mkdtempSync(join(tmpdir(), 'rag-plugin-portability-'));
try {
  // 1. Produce the real deliverable, exactly as a release would.
  const packed = execFileSync('pnpm', ['pack', '--pack-destination', work], {
    cwd: pluginDir,
    encoding: 'utf8',
  }).trim().split('\n').pop();
  const tarball = resolve(work, packed); // pnpm prints an absolute path
  note(`packed ${tarball}`);

  // 2. Unpack it where the source sibling does not exist.
  const extracted = join(work, 'host');
  execFileSync('mkdir', ['-p', extracted]);
  execFileSync('tar', ['-xzf', tarball, '-C', extracted]);
  const root = join(extracted, 'package');

  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const bundled = new Set(manifest.bundleDependencies ?? manifest.bundledDependencies ?? []);

  // 3. No dependency may point at a path that only exists in this repository, unless the tarball
  //    carries that package itself.
  for (const [name, spec] of Object.entries(manifest.dependencies ?? {})) {
    if (typeof spec === 'string' && /^(file:|link:|\.\.?\/)/.test(spec) && !bundled.has(name)) {
      failures.push(`dependency ${name}="${spec}" cannot resolve outside this repo and is not bundled`);
    }
  }

  // 4. Nothing the host runs may import a package the host was not given.
  const walk = (dir) => readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
  const shipped = walk(root).filter((f) => /\.(js|mjs|cjs|d\.ts)$/.test(f) && !f.includes('/node_modules/'));
  const specifier = /(?:from|import|require)\s*\(?\s*['"]([^'".][^'"]*)['"]/g;
  // Relative specifiers must point at something the tarball actually carries. A vendoring step
  // that rewrote an import to a path it forgot to ship would otherwise look like success here.
  const relSpecifier = /(?:from|import|require)\s*\(?\s*['"](\.[^'"]*)['"]/g;

  const declared = new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
  ]);
  // Strip comments first: a usage example in a doc block is documentation, not a dependency.
  const stripComments = (text) =>
    text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
  for (const file of shipped) {
    const text = stripComments(readFileSync(file, 'utf8'));
    for (const [, spec] of text.matchAll(specifier)) {
      if (spec.startsWith('node:')) continue; // Node builtins ship with the host
      const pkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
      if (!declared.has(pkg)) {
        failures.push(`${relative(root, file)} imports "${spec}", which the manifest never declares`);
        continue;
      }
      if (bundled.has(pkg)) {
        try {
          statSync(join(root, 'node_modules', pkg, 'package.json'));
        } catch {
          failures.push(`${relative(root, file)} imports bundled "${pkg}", but the tarball carries no node_modules/${pkg}`);
        }
      }
    }
    for (const [, spec] of text.matchAll(relSpecifier)) {
      const target = join(dirname(file), spec);
      const candidates = [target, `${target}.js`, `${target}.d.ts`, join(target, 'index.js')];
      if (!candidates.some((c) => { try { statSync(c); return true; } catch { return false; } })) {
        failures.push(`${relative(root, file)} imports "${spec}", which the tarball does not contain`);
      }
    }
  }

  // The shared packages must be present in fact, not merely unreferenced by name.
  const vendoredEntries = !vendored ? {} : {
    'chat-core': ['index.js', 'react.js'],
    'chat-ui': ['index.js', 'styles.css'],
  };
  for (const [pkg, entries] of Object.entries(vendoredEntries)) {
    for (const entry of entries) {
      try {
        statSync(join(root, 'dist', 'vendor', pkg, entry));
      } catch {
        failures.push(`dist/vendor/${pkg} is missing its ${entry}`);
      }
    }
  }
  note(`inspected ${shipped.length} shipped files`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
}

checkPlugin(frontendDir, { vendored: true });
checkPlugin(backendDir, { vendored: false });

if (failures.length) {
  console.error('\nBackstage plugin is NOT portable:');
  for (const f of [...new Set(failures)]) console.error(`  - ${f}`);
  console.error('\nA host installing this tarball alone would fail to resolve it.');
  process.exit(1);
}
console.log('Both Backstage plugin tarballs are self-contained.');
