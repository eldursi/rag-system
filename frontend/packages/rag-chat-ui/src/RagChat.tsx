import { useCallback, useId, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { RagClient, errorTitle, ragErrorMessage } from '@rag/chat-core';
import { useRagQuery } from '@rag/chat-core/react';
import { AnswerView } from './AnswerView.js';
import './styles.css';

export type RagChatProps = ({ apiBaseUrl: string } | { client: RagClient }) & {
  className?: string;
};

function resolveClient(props: RagChatProps): RagClient {
  if ('client' in props) return props.client;
  return new RagClient({ apiBaseUrl: props.apiBaseUrl });
}

/**
 * The standalone-leg chat component: a query box, loading state, and the
 * answer view (Markdown answer, numbered citations, refusal surface,
 * footer metadata, and the feedback/report control). Consumes
 * `@rag/chat-core` only — no host-specific styling assumptions.
 */
export function RagChat(props: RagChatProps): React.JSX.Element {
  // Rebuild the client only when the identity of what was passed changes.
  const clientIdentity = 'client' in props ? props.client : props.apiBaseUrl;
  const client = useMemo<RagClient>(
    () => resolveClient(props),
    // Deliberately narrower than `props`. `resolveClient` only reads the client (or the base URL
    // it builds one from), so keying on that identity rebuilds the client exactly when it changes
    // - where depending on `props` would rebuild it on every render that passes a fresh object
    // literal, discarding the in-flight request's client each time. Verified load-bearing: the
    // rule does fire without this line, now that a linter actually runs here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clientIdentity]
  );
  const { ask, cancel, loading, result } = useRagQuery(client);
  const [text, setText] = useState('');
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
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      // An IME (Japanese, Chinese, Korean) uses Enter to CONFIRM a candidate, and that keydown
      // reaches us looking exactly like a submit. Without this guard a CJK user picking the first
      // word of their question fires the query with a half-typed sentence - and, because every
      // fresh attempt consumes a daily-cap unit, pays for it. `isComposing` is the platform's own
      // signal for "this keystroke belongs to the input method, not to you".
      if (event.nativeEvent.isComposing) return;
      const isCmdEnter = (event.metaKey || event.ctrlKey) && event.key === 'Enter';
      const isPlainEnter = event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey;
      if (isCmdEnter || isPlainEnter) {
        event.preventDefault();
        submit();
      }
    },
    [submit]
  );

  const rootClassName = ['rag-chat', props.className].filter(Boolean).join(' ');

  return (
    <div className={rootClassName}>
      <form className="rag-chat__form" onSubmit={handleFormSubmit}>
        <label className="rag-chat__label" htmlFor={inputId}>
          Ask a question
        </label>
          {/*
            `readOnly`, not `disabled`, while a request is in flight. A disabled element cannot hold
            focus, so pressing Enter used to disable the very element the user was focused on and
            drop focus to <body> for up to 35 seconds - no way to re-read or copy their own
            question, and nothing for a screen reader to return to. `readOnly` blocks edits, keeps
            focus and selection, and leaves the field in the tab order.
          */}
        <textarea
          id={inputId}
          className="rag-chat__input"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask about internal docs..."
          rows={3}
          readOnly={loading}
        />
        <div className="rag-chat__actions">
          <button className="rag-chat__submit" type="submit" disabled={loading || !text.trim()}>
            {loading ? 'Asking…' : 'Ask'}
          </button>
          {/*
            The escape hatch. Rendered only while a request is in flight, so the control appears
            exactly when it can do something. Without it the only way out of a wedged request was
            the deadline - correct, but up to 35 seconds of waiting for a user who has already
            decided they are done.
          */}
          {loading && (
            <button className="rag-chat__cancel" type="button" onClick={cancel}>
              Stop
            </button>
          )}
        </div>
      </form>

      <div className="rag-chat__result" aria-live="polite">
        {loading && <p className="rag-chat__status">Thinking…</p>}
        {!loading && result && !result.ok && (
          <div className="rag-chat__error" role="alert">
            {/* Was a two-way stopped/failed split, which gave a cap exhausted, a deliberate
                pause and a broken backend the same three words. `errorTitle` is exhaustive over
                the narrowed kind union, so a new kind is a compile error rather than a silent
                fall-through to the generic heading. */}
            <p className="rag-chat__error-title">{errorTitle(result.error.kind)}</p>
            {/* An abort's raw message is a runtime artefact; `ragErrorMessage` turns the two
                abort kinds into copy that says which one happened, and passes every real backend
                message through untouched. */}
            <p>{ragErrorMessage(result.error)}</p>
          </div>
        )}
        {!loading && result && result.ok && <AnswerView answer={result.answer} client={client} />}
      </div>
    </div>
  );
}
