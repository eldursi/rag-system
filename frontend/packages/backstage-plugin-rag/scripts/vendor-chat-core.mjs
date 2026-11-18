#!/usr/bin/env node
// F6: make the published plugin self-contained.
//
// The plugin consumes the shared runtime `@rag/chat-core`, which lives in this repository and is
// not published to any registry. Depending on it through `file:../rag-chat-core` meant the tarball
// advertised a dependency that exists only here: `pnpm pack --dry-run` and a local typecheck both
// passed, while a host installing the tarball alone got emitted JavaScript importing a package npm
// could not resolve.
//
// Of the three supported distribution paths (publish both packages to a registry, bundle the
// shared runtime, or document a verified vendored layout) bundling is the one that needs no
// registry, no publishing credentials and no extra host instructions. chat-core is four modules
// with no runtime dependency beyond `react`, which the plugin already declares as a peer, so it
// vendors cleanly.
//
// Source imports stay `@rag/chat-core` - developers and typecheck see no change. Only the EMITTED
// artifacts are rewritten, to relative paths inside the package. `@rag/chat-core` is therefore a
// build-time dependency (devDependencies), never something a host has to resolve.
//
// scripts/verify-plugin-portability.mjs in the frontend workspace proves the result.
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(here, '..');
const dist = join(pluginDir, 'dist');
const coreDist = join(pluginDir, '..', 'rag-chat-core', 'dist');
const vendorDir = join(dist, 'vendor', 'chat-core');

if (!existsSync(coreDist)) {
  console.error(
    `@rag/chat-core is not built (${coreDist} missing).\n` +
      'Build it first: pnpm --filter @rag/chat-core run build',
  );
  process.exit(1);
}
if (!existsSync(dist)) {
  console.error(`${dist} missing - run tsc before vendoring.`);
  process.exit(1);
}

// Ship the compiled runtime and its types; source maps point at sources the tarball does not
// carry, so they would only produce broken lookups in a host.
cpSync(coreDist, vendorDir, {
  recursive: true,
  filter: (src) => statSync(src).isDirectory() || !src.endsWith('.map'),
});

const entries = { '@rag/chat-core/react': 'react.js', '@rag/chat-core': 'index.js' };
const walk = (dir) =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });

let rewritten = 0;
for (const file of walk(dist)) {
  if (file.startsWith(vendorDir) || !/\.(js|d\.ts)$/.test(file)) continue;
  const before = readFileSync(file, 'utf8');
  let after = before;
  // Longest specifier first, so '@rag/chat-core/react' is not partially matched by '@rag/chat-core'.
  for (const [specifier, target] of Object.entries(entries)) {
    let rel = relative(dirname(file), join(vendorDir, target));
    if (!rel.startsWith('.')) rel = `./${rel}`;
    after = after.replaceAll(`'${specifier}'`, `'${rel}'`).replaceAll(`"${specifier}"`, `"${rel}"`);
  }
  if (after !== before) {
    writeFileSync(file, after);
    rewritten += 1;
  }
}

console.log(`vendored @rag/chat-core into dist/vendor/chat-core (${rewritten} files rewritten)`);
