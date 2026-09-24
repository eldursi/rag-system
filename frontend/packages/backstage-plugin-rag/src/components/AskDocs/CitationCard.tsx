import { Card, CardContent, Link, Typography, makeStyles } from '@material-ui/core';
import type { RagCitation } from '@rag/chat-core';

export interface CitationCardProps {
  index: number;
  citation: RagCitation;
}

const useStyles = makeStyles((theme) => ({
  card: {
    marginBottom: theme.spacing(1),
  },
  index: {
    display: 'inline-block',
    marginRight: theme.spacing(1),
  },
}));

function isHttpUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

// A citation is a POINTER to a source, not the whole document - render a short preview. Strip a
// leading YAML frontmatter fence (--- ... ---) and collapse whitespace, then clip at a word boundary.
const SNIPPET_MAX = 220;
function previewSnippet(snippet: string | undefined): string | null {
  if (!snippet) return null;
  const cleaned = snippet.replace(/^\s*---[\s\S]*?---\s*/, '').replace(/\s+/g, ' ').trim();
  if (cleaned === '') return null;
  if (cleaned.length <= SNIPPET_MAX) return cleaned;
  const clipped = cleaned.slice(0, SNIPPET_MAX);
  const lastSpace = clipped.lastIndexOf(' ');
  return `${(lastSpace > SNIPPET_MAX * 0.6 ? clipped.slice(0, lastSpace) : clipped).trimEnd()}…`;
}

function formatFreshness(modifiedAt: number | undefined): string | null {
  if (modifiedAt === undefined) return null;
  // `modifiedAt` is epoch SECONDS (from the `modified_at` sidecar); JS Date wants milliseconds.
  const date = new Date(modifiedAt * 1000);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * A single numbered citation source card. The source link only renders as a
 * clickable `<Link>` when `sourceUri` is an http(s) URL — anything else
 * (a bare doc ID, a malformed URI) renders as plain text instead.
 */
export function CitationCard({ index, citation }: CitationCardProps): React.JSX.Element {
  const classes = useStyles();
  const clickable = isHttpUrl(citation.sourceUri);
  const freshness = formatFreshness(citation.modifiedAt);
  const snippet = previewSnippet(citation.snippet);
  const label = citation.title?.trim() || citation.sourceUri || `Source ${index}`;

  return (
    <Card variant="outlined" className={classes.card}>
      <CardContent>
        <Typography variant="subtitle2" component="div">
          {/* NOT aria-hidden. The answer refers to its sources as [1], [2]; hiding the number
              left a screen-reader user with an unnumbered list of titles and no way to map a
              claim to its source. The standalone leg announces it - the two legs disagreed. */}
          <span className={classes.index}>[{index}]</span>
          {clickable ? (
            <Link href={citation.sourceUri} target="_blank" rel="noopener noreferrer">
              {label}
            </Link>
          ) : (
            label
          )}
        </Typography>
        {snippet && (
          <Typography variant="body2" color="textSecondary">
            {snippet}
          </Typography>
        )}
        {freshness && (
          <Typography variant="caption" color="textSecondary">
            Updated {freshness}
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}
