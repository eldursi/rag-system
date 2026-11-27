// `<RagChat>`: the question box, status line and the conversation thread. It only draws what
// `rag-chat-core` decides; request and thread state live in `useRagConversation`.
// The standalone page and the Backstage plugin both render it; the plugin themes it through `style`.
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

/** The chat both surfaces render: question box, loading state and one turn per question. */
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
    // The field empties once an answer is in the thread; after an error, a timeout or a Stop the
    // question stays, so the reader can send it again with one press.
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
          `readOnly`, not `disabled`, while a request is in flight: a disabled field loses focus,
          while `readOnly` blocks edits, keeps focus and selection, and stays in the tab order.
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
          {/* Shown only while a request is in flight, the only time it can do something. */}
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
        "New conversation": the next question starts without the earlier turns' context. Shown
        once there is something to forget; it also stops a request in flight.
      */}
      {conversation.turns.length > 0 && (
        <button className="rag-chat__new" type="button" onClick={reset}>
          New conversation
        </button>
      )}
    </div>
  );
}
