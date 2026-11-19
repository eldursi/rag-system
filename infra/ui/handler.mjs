// UI Lambda: serves the static RAG console page (index.html) on GET / of the same REST API that
// serves /query, so the page shares the API's one URL and protection (ADR-0019: the API is public, no IP
// allowlist; the UI is served from the API itself so one switch can protect both).
//
// Stdlib-only, no bundler (same pattern as the Python exporters): the handler reads the sibling
// index.html once, at cold start. Only RagRetrievalStack deploys a console, in dev (D-51).
import { readFileSync } from "node:fs";

const HTML = readFileSync(new URL("./index.html", import.meta.url), "utf8");

export async function handler() {
  return {
    statusCode: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      // The page is self-contained (inline CSS/JS, no external hosts) so lock the CSP down to self.
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
    body: HTML,
  };
}
