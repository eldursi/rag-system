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

  // Draw every diagram at its natural size, never shrunk to the column (owner rule: never shrink text).
  // Material calls initialize() again with its own config, so wrap it and add useMaxWidth: false to each kind.
  // A wide diagram then scrolls inside its box (extra.css, `.md-typeset .mermaid`).
  const initialize = window.mermaid.initialize.bind(window.mermaid);
  window.mermaid.initialize = (config = {}) => {
    const natural = {};
    for (const kind of ["flowchart", "sequence", "state", "class", "er", "gantt", "journey", "mindmap", "timeline"]) {
      natural[kind] = { ...(config[kind] || {}), useMaxWidth: false };
    }
    return initialize({ ...config, ...natural });
  };

  // A scrollable diagram box must take keyboard focus, so a keyboard user can scroll it with the arrow keys.
  const label = (box) => {
    if (box.hasAttribute("tabindex")) return;
    box.setAttribute("tabindex", "0");
    box.setAttribute("role", "region");
    box.setAttribute("aria-label", "Diagram. Scroll horizontally to read all of it.");
  };
  new MutationObserver(() => document.querySelectorAll("div.mermaid").forEach(label))
    .observe(document.documentElement, { childList: true, subtree: true });
}
