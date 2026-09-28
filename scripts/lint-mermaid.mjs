#!/usr/bin/env node
// Guards the docs' Mermaid diagrams against known silent syntax breakers.
//
// Why this exists: Mermaid treats `;` as a statement separator, so a semicolon inside a
// sequence-diagram message or a node label throws a parse error, and mermaid.run() halts
// the whole batch on the first error - leaving that diagram AND every one after it as raw
// source. It fails the same way in GitHub, Cursor, and MkDocs, and the failure is silent
// (no build error), so it is easy to reintroduce. This check makes it a red checkpoint.
//
// Scans every ```mermaid fenced block under docs/ and fails on a semicolon in a content
// line. Runs with zero dependencies (Node built-ins only).
//
// KNOW WHAT THIS DOES NOT DO: it checks ONE failure class. Any other Mermaid syntax error -
// an unbalanced alt/end, a bad arrow, a misspelled diagram type - has exactly the same
// batch-halting, build-passing, silently-raw-source consequence described above, and nothing
// in `npm run check` catches it. Adding a real parser would mean pulling Mermaid (a browser
// library) plus a DOM shim into the toolchain, which ADR-0014's test - a dependency must
// remove more than it adds - does not obviously justify for this.
//
// So it is verified by hand instead, and here is the recipe, because it is quick and not
// obvious: `mkdocs build` puts a bundled Mermaid at `site/javascripts/mermaid.min.js`; open
// any built docs page, then `await mermaid.parse(src)` each fenced block - it throws on
// exactly the errors this script cannot see. All 23 blocks under `docs/` (excluding
// review-evidence) parsed clean on 2026-09-28.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const DOCS_DIR = "docs";
const FENCE_OPEN = /^\s*```mermaid\s*$/;
const FENCE_CLOSE = /^\s*```\s*$/;

/** Recursively collect every .md file under a directory. */
function markdownFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...markdownFiles(full));
    else if (entry.endsWith(".md")) out.push(full);
  }
  return out;
}

const findings = [];
for (const file of markdownFiles(DOCS_DIR)) {
  const lines = readFileSync(file, "utf8").split("\n");
  let inBlock = false;
  lines.forEach((line, i) => {
    if (!inBlock && FENCE_OPEN.test(line)) {
      inBlock = true;
      return;
    }
    if (inBlock && FENCE_CLOSE.test(line)) {
      inBlock = false;
      return;
    }
    if (inBlock && line.includes(";")) {
      findings.push({ file: relative(".", file), line: i + 1, text: line.trim() });
    }
  });
}

if (findings.length > 0) {
  console.error("Mermaid lint: found semicolon(s) inside mermaid block(s).");
  console.error("Mermaid reads `;` as a statement separator - replace it (e.g. with an em-dash).\n");
  for (const f of findings) console.error(`  ${f.file}:${f.line}: ${f.text}`);
  console.error(`\n${findings.length} issue(s).`);
  process.exit(1);
}

console.log("Mermaid lint: OK (no semicolons inside mermaid blocks).");
