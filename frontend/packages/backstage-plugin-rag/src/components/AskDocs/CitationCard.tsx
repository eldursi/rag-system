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
  const label = citation.title?.trim() || citation.sourceUri || `Source ${index}`;

  return (
    <Card variant="outlined" className={classes.card}>
      <CardContent>
        <Typography variant="subtitle2" component="div">
          <span className={classes.index} aria-hidden="true">
            [{index}]
          </span>
          {clickable ? (
            <Link href={citation.sourceUri} target="_blank" rel="noopener noreferrer">
              {label}
            </Link>
          ) : (
            label
          )}
        </Typography>
        {citation.snippet && (
          <Typography variant="body2" color="textSecondary">
            {citation.snippet}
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
