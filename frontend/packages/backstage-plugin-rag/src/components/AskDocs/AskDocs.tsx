import { useCallback, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Box, Button, CircularProgress, TextField, Typography, makeStyles } from '@material-ui/core';
import { Alert } from '@material-ui/lab';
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
export function AskDocs(): React.JSX.Element {
  const classes = useStyles();
  const client = useRagClient();
  const { ask, loading, result } = useRagQuery(client);
  const [text, setText] = useState('');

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
          label="Ask a question"
          placeholder="Ask about internal docs…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          multiline
          minRows={3}
          variant="outlined"
          fullWidth
          disabled={loading}
        />
        <div className={classes.actions}>
          <Button type="submit" color="primary" variant="contained" disabled={loading || !text.trim()}>
            {loading ? 'Asking…' : 'Ask'}
          </Button>
          {loading && <CircularProgress size={20} aria-label="Loading answer" />}
        </div>
      </form>

      <div className={classes.result} aria-live="polite">
        {!loading && result && !result.ok && (
          <Alert severity="error" role="alert">
            <Typography variant="body2">{result.error.error}</Typography>
          </Alert>
        )}
        {!loading && result && result.ok && <AnswerView answer={result.answer} client={client} />}
      </div>
    </Box>
  );
}
