// The thumbs-up / report-a-problem control under an answer, with Material UI.
// Ticket 19 deletes this copy of the `@rag/chat-ui` control.
import { useEffect, useState, type FormEvent } from 'react';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Snackbar,
  TextField,
  Tooltip,
  Typography,
} from '@material-ui/core';
import { ThumbUp as ThumbUpIcon, ThumbDown as ThumbDownIcon } from '@material-ui/icons';
import type { RagClient } from '@rag/chat-core';
import { useRagFeedback } from '@rag/chat-core/react';

/** How long the "Thanks — reported" toast stays; the status line beside it stays for good. */
const TOAST_MS = 4000;

export interface FeedbackControlProps {
  client: RagClient;
  traceId: string;
}

/**
 * The "report a problem" control. 👍 submits verdict
 * 'up' immediately; 👎 opens a small comment dialog whose Submit posts
 * verdict 'down' with the (optional) comment via `useRagFeedback`. Either
 * path ends in a "Thanks — reported" confirmation (a transient Snackbar
 * plus a persistent status line, so it survives the Snackbar's auto-hide
 * for screen-reader / no-JS-timer users).
 */
export function FeedbackControl({ client, traceId }: FeedbackControlProps): React.JSX.Element {
  const { submit, state } = useRagFeedback(client);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [comment, setComment] = useState('');
  const [toastOpen, setToastOpen] = useState(false);

  useEffect(() => {
    if (state === 'sent') {
      setToastOpen(true);
    }
  }, [state]);

  const handleUp = (): void => {
    void submit({ traceId, verdict: 'up' });
  };

  const handleDialogSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void submit({ traceId, verdict: 'down', comment: comment.trim() || undefined });
    setDialogOpen(false);
  };

  if (state === 'sent') {
    return (
      <Box display="flex" alignItems="center">
        <Typography variant="body2" color="textSecondary" role="status">
          Thanks — reported
        </Typography>
        <Snackbar
          open={toastOpen}
          autoHideDuration={TOAST_MS}
          onClose={() => setToastOpen(false)}
          message="Thanks — reported"
        />
      </Box>
    );
  }

  return (
    <Box display="flex" alignItems="center">
      <Tooltip title="This answer was helpful">
        <span>
          <IconButton
            size="small"
            onClick={handleUp}
            disabled={state === 'sending'}
            aria-label="This answer was helpful"
          >
            <ThumbUpIcon fontSize="small" />
          </IconButton>
        </span>
      </Tooltip>
      <Tooltip title="Report a problem with this answer">
        <span>
          <IconButton
            size="small"
            onClick={() => setDialogOpen(true)}
            disabled={state === 'sending'}
            aria-label="Report a problem with this answer"
          >
            <ThumbDownIcon fontSize="small" />
          </IconButton>
        </span>
      </Tooltip>
      {state === 'error' && (
        <Typography variant="caption" color="error" role="alert">
          Couldn&apos;t submit feedback. Please try again.
        </Typography>
      )}

      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} fullWidth maxWidth="xs">
        <form onSubmit={handleDialogSubmit}>
          <DialogTitle>Report a problem</DialogTitle>
          <DialogContent>
            {/*
              `autoFocus` is CORRECT here and the rule cannot model why. This is a modal dialog,
              and the WAI-ARIA authoring practices say focus moves into a dialog when it opens -
              without it a keyboard user lands on a dialog they must then hunt for. The rule is a
              blunt heuristic aimed at autofocus on ordinary page loads, which is a different
              thing. Scoped to this line rather than switched off for the workspace.
            */}
            {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
            <TextField autoFocus
              fullWidth
              multiline
              minRows={3}
              variant="outlined"
              label="What went wrong? (optional)"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button type="submit" color="primary" variant="contained">
              Submit
            </Button>
          </DialogActions>
        </form>
      </Dialog>
    </Box>
  );
}
