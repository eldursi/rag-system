// UI Lambda: serves the static RAG console page (index.html) on GET / of the same REST API that
// serves /query, so the page shares the API's one URL and protection (ADR-0019: the API is public, no IP
// allowlist; the UI is served from the API itself so one switch can protect both).
//
// Stdlib-only, no bundler (same pattern as the Python exporters): the handler reads the sibling
// index.html at cold start and substitutes {{ENGINE_LABEL}} so each deployed engine's console
// announces which engine it is. Only RagRetrievalStack deploys a console now, on the S3 Vectors
// engine: the managed-KB engine's stack, the legacy RagStack, was deleted (D-109).
import { readFileSync } from "node:fs";

// ENGINE_LABEL is substituted into the HTML, so escape it - today only trusted constants are
// passed, but a future/custom label containing markup would otherwise be parsed as HTML (and the
// page's CSP allows inline script, so it would not be blocked). Defense in depth.
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const HTML = readFileSync(new URL("./index.html", import.meta.url), "utf8").replace(
  /\{\{ENGINE_LABEL\}\}/g,
  escapeHtml(process.env.ENGINE_LABEL || "engine"),
);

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
