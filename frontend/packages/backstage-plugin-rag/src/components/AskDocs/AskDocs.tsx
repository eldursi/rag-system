import { useCallback, useId, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Box, Button, CircularProgress, TextField, Typography, makeStyles } from '@material-ui/core';
import { Alert, AlertTitle } from '@material-ui/lab';
import { errorTitle, errorTone, ragErrorMessage } from '@rag/chat-core';
import type { RagErrorTone } from '@rag/chat-core';
import { useRagQuery } from '@rag/chat-core/react';
import { useRagClient } from '../../hooks/useRagClient.js';
import { AnswerView } from './AnswerView.js';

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

/**
 * The RAG chat UI (Backstage leg): a query box, loading state, and the
 * answer view (Markdown answer, numbered citations, a distinct refusal
 * surface, footer metadata chips, and the feedback/report control).
 * Consumes `@rag/chat-core`'s `useRagQuery` hook against a client built
 * from Backstage config + `fetchApi` (see `useRagClient`).
 */
// Material-UI's severity vocabulary, kept here rather than in chat-core: the tone is a product
// decision shared by both legs, the colour it maps to is this leg's design system.
function severityFor(tone: RagErrorTone): 'info' | 'warning' | 'error' {
  switch (tone) {
    case 'paused':
    case 'stopped':
      return 'info';
    case 'budget':
    case 'rejected':
    // Not an error in this deployment's sense: the service is healthy and this network cannot reach
    // it. A warning tells the reader to act without implying something is broken.
    case 'blocked':
      return 'warning';
    case 'broken':
      return 'error';
  }
}

export function AskDocs(): React.JSX.Element {
  const classes = useStyles();
  const client = useRagClient();
  const { ask, cancel, loading, result } = useRagQuery(client);
  const [text, setText] = useState('');
  // Material-UI v4's TextField only emits `htmlFor` when it is GIVEN an id - unlike v5, it does
  // not generate one. Without this the visible "Ask a question" label was not programmatically
  // associated with the field, so a screen reader announced an unlabelled text box. Found by the
  // first test written against this package, which could not locate the input by its own label.
  // The standalone leg has always done this via useId.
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
      // An IME uses Enter to CONFIRM a candidate; that keydown is indistinguishable from a submit
      // without this check. A CJK user picking the first word of their question would otherwise
      // fire the query half-typed, and each fresh attempt consumes a daily-cap unit.
      if ((event.nativeEvent as KeyboardEventInit).isComposing) return;
      const isSubmitCombo =
        event.key === 'Enter' && (event.metaKey || event.ctrlKey || !event.shiftKey);
      if (isSubmitCombo) {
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
          // and nothing for a screen reader to return to. Matches the standalone leg.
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
          A screen reader needs TEXT here. Both branches below are gated on `!loading`, so while a
          request was in flight this live region was empty and a screen-reader user heard nothing
          at all for up to 35 seconds. The CircularProgress above is not a substitute: it sits
          OUTSIDE this region, and a role="progressbar" appearing in the DOM is not an
          announcement. The standalone leg has always rendered a status line here; this leg did
          not, and having no tests is why nobody noticed.
        */}
        {loading && <Typography variant="body2">Searching the docs…</Typography>}
        {!loading && result && !result.ok && (
          // Was `isRagAbortError(...) ? 'info' : 'error'`, which put a cap exhausted, a
          // deliberate pause and a broken backend in one red box. The tone comes from the now
          // narrowed `kind` union, so the three read differently before the message is read at
          // all. `ragErrorMessage` still supplies the sentence - caller-safe copy from the
          // backend ([[D-36]]), with the two client-side abort kinds written here.
          <Alert severity={severityFor(errorTone(result.error.kind))} role="alert">
            <AlertTitle>{errorTitle(result.error.kind)}</AlertTitle>
            <Typography variant="body2">{ragErrorMessage(result.error)}</Typography>
          </Alert>
        )}
        {!loading && result && result.ok && <AnswerView answer={result.answer} client={client} />}
      </div>
    </Box>
  );
}
