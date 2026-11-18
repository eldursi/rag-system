// Draws one numbered source card from a `CitationView` (D-60).
// Must not decide the label, link or freshness text; that is `rag-chat-core`.
import type { CitationView } from '@rag/chat-core';

export interface CitationCardProps {
  citation: CitationView;
}

/**
 * A single numbered citation source card, drawn from a `CitationView` (the view-model decides the
 * label, whether it is a link, the preview and the freshness date).
 *
 * The number is a `<span>`, not a button: there is no behaviour behind the marker; the LINK is the
 * control.
 *
 * It is still announced, not `aria-hidden`: the answer text refers to sources as [1], [2], so a
 * screen-reader user needs the number to map a claim to its source.
 */
export function CitationCard({ citation }: CitationCardProps): React.JSX.Element {
  return (
    <li className="rag-chat__citation">
      <span className="rag-chat__citation-marker">{citation.index}</span>
      <div className="rag-chat__citation-body">
        {citation.href ? (
          <a
            className="rag-chat__citation-title"
            href={citation.href}
            target="_blank"
            rel="noopener noreferrer"
          >
            {citation.label}
          </a>
        ) : (
          <span className="rag-chat__citation-title">{citation.label}</span>
        )}
        {citation.snippet && <p className="rag-chat__citation-snippet">{citation.snippet}</p>}
        {citation.freshness && <p className="rag-chat__citation-freshness">Updated {citation.freshness}</p>}
      </div>
    </li>
  );
}
