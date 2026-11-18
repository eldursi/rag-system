// The Backstage surface's question box, status line and answer area.
// It only draws what `rag-chat-core` decides (D-60). Ticket 19 deletes this duplicate of `RagChat`.
import { useCallback, useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Box, Button, CircularProgress, TextField, Typography, makeStyles } from '@material-ui/core';
import { Alert, AlertTitle } from '@material-ui/lab';
import { isSubmitKey, toErrorView } from '@rag/chat-core';
import type { ErrorView, RagErrorTone } from '@rag/chat-core';
import { useRagQuery } from '@rag/chat-core/react';
import { useRagClient } from '../../hooks/useRagClient.js';
import { AnswerView, IndexNotice } from './AnswerView.js';

const useStyles = makeStyles((theme) => ({
  form: {
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(2),
    marginBottom: theme.spacing(3),
  },
  actions: {
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(2),
  },
  result: {
    marginTop: theme.spacing(2),
  },
}));

// Material-UI's severity vocabulary, kept here rather than in chat-core: the tone is a product
// decision shared by both surfaces, the colour it maps to is this surface's design system.
function severityFor(tone: RagErrorTone): 'info' | 'warning' | 'error' {
  switch (tone) {
    case 'paused':
    case 'stopped':
      return 'info';
    case 'budget':
    case 'rejected':
    // A proxy refused the request (D-89); the service is healthy. A warning tells the reader to
    // act without implying something is broken.
    case 'blocked':
      return 'warning';
    case 'broken':
      return 'error';
  }
}

// Draws an `ErrorView`; the title, tone and sentence come from `@rag/chat-core`.
function ErrorAlert({ error }: { error: ErrorView }): React.JSX.Element {
  return (
    <Alert severity={severityFor(error.tone)} role="alert">
      <AlertTitle>{error.title}</AlertTitle>
      <Typography variant="body2">{error.message}</Typography>
      <IndexNotice index={error.index} />
    </Alert>
  );
}

/**
 * The RAG chat UI (Backstage surface): a query box, loading state, and the
 * answer view (Markdown answer, numbered citations, a distinct refusal
 * surface, footer metadata chips, and the feedback/report control).
 * Consumes `@rag/chat-core`'s `useRagQuery` hook against a client built
 * from Backstage config + `fetchApi` (see `useRagClient`).
 */
export function AskDocs(): React.JSX.Element {
  const classes = useStyles();
  const client = useRagClient();
  const { ask, cancel, loading, result } = useRagQuery(client);
  const [text, setText] = useState('');
  // Material-UI v4's TextField emits `htmlFor` only when it is GIVEN an id; without it a screen
  // reader announces an unlabelled text box.
  const inputId = useId();

  const submit = useCallback(() => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;
    void ask(trimmed);
  }, [ask, loading, text]);

  const handleFormSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      submit();
    },
    [submit]
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      // One rule for both surfaces, in chat-core (ticket 19 deletes this duplicate component).
      if (isSubmitKey({
          key: event.key,
          shiftKey: event.shiftKey,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          isComposing: (event.nativeEvent as KeyboardEventInit).isComposing,
        })) {
        event.preventDefault();
        submit();
      }
    },
    [submit]
  );

  return (
    <Box>
      <form className={classes.form} onSubmit={handleFormSubmit}>
        <TextField
          id={inputId}
          label="Ask a question"
          placeholder="Ask about internal docs…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          multiline
          minRows={3}
          variant="outlined"
          fullWidth
          // `readOnly`, not `disabled`: a disabled field cannot hold focus, so submitting used to
          // drop focus to <body> for up to 35 seconds, with no way to re-read or copy the question
          // and nothing for a screen reader to return to. Matches the standalone surface.
          InputProps={{ readOnly: loading }}
        />
        <div className={classes.actions}>
          <Button type="submit" color="primary" variant="contained" disabled={loading || !text.trim()}>
            {loading ? 'Asking…' : 'Ask'}
          </Button>
          {loading && <CircularProgress size={20} aria-label="Loading answer" />}
          {/*
            The escape hatch, shown only while a request is in flight. Without it the only way
            out of a wedged request was the 35s deadline - correct, but a long wait for a user
            who has already decided they are done.
          */}
          {loading && (
            <Button type="button" variant="outlined" onClick={cancel}>
              Stop
            </Button>
          )}
        </div>
      </form>

      <div className={classes.result} aria-live="polite">
        {/*
          A screen reader needs TEXT in this live region while a request is in flight; the
          CircularProgress sits outside it and is not an announcement.
        */}
        {loading && <Typography variant="body2">Searching the docs…</Typography>}
        {!loading && result && !result.ok && (
          <ErrorAlert error={toErrorView(result.error)} />
        )}
        {!loading && result && result.ok && <AnswerView answer={result.answer} client={client} />}
      </div>
    </Box>
  );
}
