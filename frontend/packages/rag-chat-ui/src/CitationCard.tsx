export interface CitationCardProps {
  index: number;
  citation: {
    title?: string;
    sourceUri?: string;
    snippet?: string;
    modifiedAt?: number;
  };
}

function isHttpUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function formatFreshness(modifiedAt: number | undefined): string | null {
  if (!modifiedAt && modifiedAt !== 0) return null;
  // `modifiedAt` is epoch SECONDS (from the `modified_at` sidecar); JS Date wants milliseconds.
  const date = new Date(modifiedAt * 1000);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * A single numbered citation source card. The numbered marker is a real
 * focusable `<button>` (not a hover-only affordance) so keyboard and
 * screen-reader users can reach every citation. The source link is only
 * rendered as a clickable `<a>` when `sourceUri` is an http(s) URL.
 */
export function CitationCard({ index, citation }: CitationCardProps): React.JSX.Element {
  const clickable = isHttpUrl(citation.sourceUri);
  const freshness = formatFreshness(citation.modifiedAt);
  const label = citation.title?.trim() || citation.sourceUri || `Source ${index}`;

  return (
    <li className="rag-chat__citation">
      <button
        type="button"
        className="rag-chat__citation-marker"
        aria-label={`Citation ${index}: ${label}`}
      >
        {index}
      </button>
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
        {citation.snippet && <p className="rag-chat__citation-snippet">{citation.snippet}</p>}
        {freshness && <p className="rag-chat__citation-freshness">Updated {freshness}</p>}
      </div>
    </li>
  );
}
