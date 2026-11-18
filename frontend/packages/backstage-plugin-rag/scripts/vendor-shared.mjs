#!/usr/bin/env node
// D-30, extended by D-90: make the published plugin self-contained.
//
// The plugin renders `@rag/chat-ui`, which runs on `@rag/chat-core`. Both live in this repository
// and are published to no registry, so a tarball that imported them by name would install in a
// host and then fail to resolve them. This script copies both compiled packages into the
// plugin's `dist/vendor/` and rewrites every import of them to a relative path.
//
// Source imports stay `@rag/chat-core` and `@rag/chat-ui`: developers and typecheck see no change.
// Both are therefore build-time `file:` devDependencies, never something a host resolves.
// chat-ui's own runtime dependency, `react-markdown`, is a pinned plugin `dependency` instead,
// and `react` is a plugin peer. chat-ui's `styles.css` ships beside its JavaScript, which imports
// it; the plugin's `sideEffects: ["*.css"]` keeps a host bundler from dropping that import.
//
// A new entry point of either package must be added to `packages` below.
// scripts/verify-plugin-portability.mjs in the frontend workspace proves the result.
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = join(here, '..');
const dist = join(pluginDir, 'dist');
const vendorRoot = join(dist, 'vendor');

// Per package: where its build is, where it lands, and its specifiers -> files. Longest specifier
// first, so '@rag/chat-core/react' is not partially matched by '@rag/chat-core'.
const packages = [
  {
    name: '@rag/chat-core',
    source: join(pluginDir, '..', 'rag-chat-core', 'dist'),
    target: join(vendorRoot, 'chat-core'),
    entries: { '@rag/chat-core/react': 'react.js', '@rag/chat-core': 'index.js' },
  },
  {
    name: '@rag/chat-ui',
    source: join(pluginDir, '..', 'rag-chat-ui', 'dist'),
    target: join(vendorRoot, 'chat-ui'),
    entries: { '@rag/chat-ui/styles.css': 'styles.css', '@rag/chat-ui': 'index.js' },
  },
];

if (!existsSync(dist)) {
  console.error(`${dist} missing - run tsc before vendoring.`);
  process.exit(1);
}
for (const pkg of packages) {
  if (!existsSync(pkg.source)) {
    console.error(
      `${pkg.name} is not built (${pkg.source} missing).\n` +
        `Build it first: pnpm --filter ${pkg.name} run build`
    );
    process.exit(1);
  }
  // Ship the compiled runtime, its types and its CSS; source maps point at sources the tarball
  // does not carry, so they would only produce broken lookups in a host.
  cpSync(pkg.source, pkg.target, {
    recursive: true,
    filter: (src) => statSync(src).isDirectory() || !src.endsWith('.map'),
  });
}

const walk = (dir) =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });

// Every emitted file is rewritten, the vendored chat-ui included: it imports chat-core by name.
let rewritten = 0;
for (const file of walk(dist)) {
  if (!/\.(js|d\.ts)$/.test(file)) continue;
  const before = readFileSync(file, 'utf8');
  let after = before;
  for (const pkg of packages) {
    // A vendored package never imports itself by name, so its own specifiers are left alone.
    if (file.startsWith(pkg.target)) continue;
    for (const [specifier, target] of Object.entries(pkg.entries)) {
      let rel = relative(dirname(file), join(pkg.target, target));
      if (!rel.startsWith('.')) rel = `./${rel}`;
      after = after.replaceAll(`'${specifier}'`, `'${rel}'`).replaceAll(`"${specifier}"`, `"${rel}"`);
    }
  }
  if (after !== before) {
    writeFileSync(file, after);
    rewritten += 1;
  }
}

console.log(
  `vendored ${packages.map((p) => p.name).join(' and ')} into dist/vendor (${rewritten} files rewritten)`
);
