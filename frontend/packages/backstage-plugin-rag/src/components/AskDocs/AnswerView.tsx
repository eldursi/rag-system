import { Box, Chip, List, Typography, makeStyles } from '@material-ui/core';
import { Alert, AlertTitle } from '@material-ui/lab';
import { MarkdownContent } from '@backstage/core-components';
import { toAnswerView } from '@rag/chat-core';
import type { IndexView, RagAnswer, RagClient } from '@rag/chat-core';
import { CitationCard } from './CitationCard.js';
import { FeedbackControl } from './FeedbackControl.js';

export interface AnswerViewProps {
  answer: RagAnswer;
  client: RagClient;
}

const useStyles = makeStyles((theme) => ({
  answerBody: {
    marginBottom: theme.spacing(2),
  },
  citations: {
    listStyle: 'none',
    padding: 0,
    margin: theme.spacing(0, 0, 2, 0),
  },
  meta: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: theme.spacing(1),
    marginBottom: theme.spacing(1),
  },
  refusal: {
    marginBottom: theme.spacing(2),
  },
  indexWarning: {
    marginBottom: theme.spacing(1),
  },
}));

/** The index age under a response, with a visible warning when the index is stale or partial. */
export function IndexNotice({ index }: { index?: IndexView }): React.JSX.Element | null {
  const classes = useStyles();
  if (!index) return null;
  return (
    <Box>
      <Typography variant="caption" color="textSecondary" component="p">
        {index.age}
      </Typography>
      {index.warnings.map((warning) => (
        <Alert key={warning} severity="warning" className={classes.indexWarning}>
          {warning}
        </Alert>
      ))}
    </Box>
  );
}

/**
 * Draws a single `/query` answer from the `@rag/chat-core` view-model. A refused
 * answer gets a visually and structurally distinct `Alert` surface — never
 * the normal answer body with citations/badges — so ADR-0008 honesty shows
 * in the UI: a refusal must never be mistaken for a grounded answer.
 */
export function AnswerView({ answer, client }: AnswerViewProps): React.JSX.Element {
  const classes = useStyles();
  const view = toAnswerView(answer);

  if (view.kind === 'refusal') {
    return (
      <Box>
        <Alert severity="warning" className={classes.refusal} role="status">
          <AlertTitle>{view.title}</AlertTitle>
          {view.body}
        </Alert>
        <IndexNotice index={view.index} />
        <FeedbackControl key={view.traceId} client={client} traceId={view.traceId} />
      </Box>
    );
  }

  return (
    <Box>
      <div className={classes.answerBody}>
        <MarkdownContent content={view.body} />
      </div>

      {view.citations.length > 0 && (
        <List component="ol" className={classes.citations} aria-label="Citations">
          {view.citations.map((citation) => (
            <CitationCard key={`${view.traceId}-${citation.index}`} citation={citation} />
          ))}
        </List>
      )}

      <Box className={classes.meta}>
        {view.badges.map((badge) => (
          <Chip
            key={badge.label}
            size="small"
            color={badge.tone === 'warning' ? 'secondary' : 'default'}
            variant={badge.tone === 'warning' ? 'default' : 'outlined'}
            label={badge.label}
          />
        ))}
      </Box>

      <IndexNotice index={view.index} />

      <FeedbackControl key={view.traceId} client={client} traceId={view.traceId} />
    </Box>
  );
}
