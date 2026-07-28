// Mermaid is vendored locally (docs/javascripts/mermaid.min.js, pinned 11.16.0) so the
// docs render behind a firewall / offline, with no view-time dependency on a public CDN.
//
// Material for MkDocs has its own Mermaid integration whose loader is guarded by
// `typeof mermaid == "undefined"`: because we define window.mermaid first, Material skips
// its unpkg fetch and drives initialize() + render() itself, applying the correct
// light/dark theme from the active palette.
//
// The ONLY thing we do here is turn off the UMD build's own startOnLoad auto-run, so it
// cannot race Material and double-process the <pre class="mermaid"> blocks (that race is
// what left the diagrams unrendered when two Mermaid copies were loaded).
if (window.mermaid && typeof window.mermaid.initialize === "function") {
  window.mermaid.initialize({ startOnLoad: false });
}
