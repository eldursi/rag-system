// `<RagChat>`: the question box, status line and the conversation thread (ticket 70, D-120).
// It only draws what `rag-chat-core` decides (D-60); request and thread state live in
// `useRagConversation`.
// The Backstage plugin renders it too (D-90), theming it through `style`.
import {
  useCallback,
  useId,
  useMemo,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { RagClient, isSubmitKey, toErrorView } from '@rag/chat-core';
import type { ErrorView, RagTurn } from '@rag/chat-core';
import { useRagConversation } from '@rag/chat-core/react';
import { AnswerView, IndexNotice } from './AnswerView.js';
import './styles.css';

export type RagChatProps = ({ apiBaseUrl: string } | { client: RagClient }) & {
  className?: string;
  /**
   * Inline style for the `.rag-chat` root. A host themes the component by setting the
   * `--rag-chat-*` custom properties from `styles.css` here; inline values win over the defaults.
   */
  style?: CSSProperties;
};

/** Draws an `ErrorView`; the title, tone and sentence are decided in `@rag/chat-core`. */
function ErrorBox({ error }: { error: ErrorView }): React.JSX.Element {
  return (
    <div className="rag-chat__error" role="alert">
      <p className="rag-chat__error-title">{error.title}</p>
      <p>{error.message}</p>
      <IndexNotice index={error.index} />
    </div>
  );
}

/** One turn of the thread: the question as asked, then its answer, refusal or error. */
function Turn({ turn, client }: { turn: RagTurn; client: RagClient }): React.JSX.Element {
  const { question, result } = turn;
  return (
    <div className="rag-chat__turn">
      <p className="rag-chat__question">{question}</p>
      {result.ok ? <AnswerView answer={result.answer} client={client} /> : <ErrorBox error={toErrorView(result.error)} />}
    </div>
  );
}

function resolveClient(props: RagChatProps): RagClient {
  if ('client' in props) return props.client;
  return new RagClient({ apiBaseUrl: props.apiBaseUrl });
}

/**
 * The standalone surface's chat component: a query box, loading state, and the
 * answer view (Markdown answer, numbered citations, refusal surface,
 * footer metadata, and the feedback/report control). Consumes
 * `@rag/chat-core` only — no host-specific styling assumptions.
 */
export function RagChat(props: RagChatProps): React.JSX.Element {
  // Rebuild the client only when the identity of what was passed changes.
  const clientIdentity = 'client' in props ? props.client : props.apiBaseUrl;
  const client = useMemo<RagClient>(
    () => resolveClient(props),
    // Deliberately narrower than `props`: keyed on the client identity, so a fresh props object
    // does not rebuild the client and discard the in-flight request's client.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clientIdentity]
  );
  const { ask, cancel, reset, loading, conversation } = useRagConversation(client);
  const [text, setText] = useState('');
  const inputId = useId();

  const submit = useCallback(() => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;
    // The field keeps the question while it is in flight (it stays readable and focused, see the
    // textarea below). It empties once an answer is in the thread; after an error, a timeout or a
    // Stop the question stays, so the reader can send it again with one press.
    void ask(trimmed).then((result) => {
      if (result?.ok) setText('');
    });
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
      // The submit-key rule lives in chat-core, beside the other display decisions (D-60).
      if (isSubmitKey({
          key: event.key,
          shiftKey: event.shiftKey,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          isComposing: event.nativeEvent.isComposing,
        })) {
        event.preventDefault();
        submit();
      }
    },
    [submit]
  );

  const rootClassName = ['rag-chat', props.className].filter(Boolean).join(' ');

  return (
    <div className={rootClassName} style={props.style}>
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
        {conversation.turns.map((turn, i) => (
          // Turns are only ever appended or all cleared, so the position is a stable key.
          <Turn key={i} turn={turn} client={client} />
        ))}
        {loading && <p className="rag-chat__status">Thinking…</p>}
      </div>
      {/*
        "New conversation" (ticket 70): the next question starts without the earlier turns'
        context. Shown once there is something to forget; it also stops a request in flight.
      */}
      {conversation.turns.length > 0 && (
        <button className="rag-chat__new" type="button" onClick={reset}>
          New conversation
        </button>
      )}
    </div>
  );
}
