// Draws one numbered source card from a `CitationView` (D-60) with Material UI.
// Must not decide the label, link or freshness text; that is `rag-chat-core`.
import { Card, CardContent, Link, Typography, makeStyles } from '@material-ui/core';
import type { CitationView } from '@rag/chat-core';

export interface CitationCardProps {
  citation: CitationView;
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

/**
 * A single numbered citation source card, drawn from a `CitationView` (the `@rag/chat-core`
 * view-model decides the label, whether it is a link, the preview and the freshness date).
 */
export function CitationCard({ citation }: CitationCardProps): React.JSX.Element {
  const classes = useStyles();

  return (
    <Card variant="outlined" className={classes.card}>
      <CardContent>
        <Typography variant="subtitle2" component="div">
          {/* NOT aria-hidden. The answer refers to its sources as [1], [2]; hiding the number
              left a screen-reader user with an unnumbered list of titles and no way to map a
              claim to its source. The standalone surface announces it too. */}
          <span className={classes.index}>[{citation.index}]</span>
          {citation.href ? (
            <Link href={citation.href} target="_blank" rel="noopener noreferrer">
              {citation.label}
            </Link>
          ) : (
            citation.label
          )}
        </Typography>
        {citation.snippet && (
          <Typography variant="body2" color="textSecondary">
            {citation.snippet}
          </Typography>
        )}
        {citation.freshness && (
          <Typography variant="caption" color="textSecondary">
            Updated {citation.freshness}
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}
