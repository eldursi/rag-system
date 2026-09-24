import { Box, Chip, List, makeStyles } from '@material-ui/core';
import { Alert, AlertTitle } from '@material-ui/lab';
import { MarkdownContent } from '@backstage/core-components';
import { laneLabel } from '@rag/chat-core';
import type { RagAnswer, RagClient } from '@rag/chat-core';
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
}));

/**
 * Renders a single `/query` answer. A refused (or `degraded`-with-no-content)
 * answer gets a visually and structurally distinct `Alert` surface — never
 * the normal answer body with citations/badges — so ADR-0008 honesty shows
 * in the UI: a refusal must never be mistaken for a grounded answer.
 */
export function AnswerView({ answer, client }: AnswerViewProps): React.JSX.Element {
  const classes = useStyles();
  // One call: this is the guard AND the value, and `laneLabel` is a switch, not a lookup.
  const lane = laneLabel(answer.lane);

  if (answer.refused) {
    return (
      <Box>
        <Alert severity="warning" className={classes.refusal} role="status">
          <AlertTitle>Couldn&apos;t find a grounded answer</AlertTitle>
          {answer.answer || 'This question could not be answered from the indexed corpus.'}
        </Alert>
        <FeedbackControl key={answer.traceId} client={client} traceId={answer.traceId} />
      </Box>
    );
  }

  return (
    <Box>
      <div className={classes.answerBody}>
        <MarkdownContent content={answer.answer} />
      </div>

      {answer.citations.length > 0 && (
        <List component="ol" className={classes.citations} aria-label="Citations">
          {answer.citations.map((citation, index) => (
            <CitationCard key={`${answer.traceId}-${index}`} index={index + 1} citation={citation} />
          ))}
        </List>
      )}

      <Box className={classes.meta}>
        {answer.degraded && <Chip size="small" color="secondary" label="degraded" />}
        {/* The raw tier used to render here, so a colleague read a chip saying `agentic` -
            operator vocabulary, and a word CONTEXT.md lists as one to avoid. `laneLabel` returns
            null for a tier this build does not recognise, which hides the badge rather than
            showing a value nobody can act on. */}
        {lane && <Chip size="small" variant="outlined" label={lane} />}
        <Chip size="small" variant="outlined" label={`${answer.contextUsagePercent}% context`} />
        <Chip size="small" variant="outlined" label={`${answer.latencyMs}ms`} />
        <Chip size="small" variant="outlined" label={`trace: ${answer.traceId}`} />
      </Box>

      <FeedbackControl key={answer.traceId} client={client} traceId={answer.traceId} />
    </Box>
  );
}
