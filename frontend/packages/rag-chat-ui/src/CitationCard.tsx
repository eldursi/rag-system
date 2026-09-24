import { formatFreshness, isHttpUrl, previewSnippet } from '@rag/chat-core';
export interface CitationCardProps {
  index: number;
  citation: {
    title?: string;
    sourceUri?: string;
    snippet?: string;
    modifiedAt?: number;
  };
}

/**
 * A single numbered citation source card.
 *
 * The number is a `<span>`, deliberately. It used to be a `<button>` with no `onClick` and a
 * docstring claiming it existed "so keyboard and screen-reader users can reach every citation" -
 * it reached nothing. Every answer added N focusable stops that did nothing when activated, and
 * a screen reader announced N buttons with no action. There is no behaviour behind the marker;
 * the LINK is the control.
 *
 * It is still announced, not `aria-hidden`: the answer text refers to sources as [1], [2], so a
 * screen-reader user needs the number to map a claim to its source. Not interactive is not the
 * same as not readable. The source link is only rendered as a clickable `<a>` when `sourceUri`
 * is an http(s) URL.
 */
export function CitationCard({ index, citation }: CitationCardProps): React.JSX.Element {
  const clickable = isHttpUrl(citation.sourceUri);
  const freshness = formatFreshness(citation.modifiedAt);
  const snippet = previewSnippet(citation.snippet);
  const label = citation.title?.trim() || citation.sourceUri || `Source ${index}`;

  return (
    <li className="rag-chat__citation">
      <span className="rag-chat__citation-marker">{index}</span>
      <div className="rag-chat__citation-body">
        {clickable ? (
          <a
            className="rag-chat__citation-title"
            href={citation.sourceUri}
            target="_blank"
            rel="noopener noreferrer"
          >
            {label}
          </a>
        ) : (
          <span className="rag-chat__citation-title">{label}</span>
        )}
        {snippet && <p className="rag-chat__citation-snippet">{snippet}</p>}
        {freshness && <p className="rag-chat__citation-freshness">Updated {freshness}</p>}
      </div>
    </li>
  );
}
