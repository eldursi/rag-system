// Draws one answer from `toAnswerView` (D-60) for the standalone surface.
// Must not decide wording or badges; that is `rag-chat-core`.
import ReactMarkdown from 'react-markdown';
import { toAnswerView } from '@rag/chat-core';
import type { IndexView, RagAnswer, RagClient } from '@rag/chat-core';
import { CitationCard } from './CitationCard.js';
import { FeedbackControl } from './FeedbackControl.js';

export interface AnswerViewProps {
  answer: RagAnswer;
  client: RagClient;
}

/** The index age under a response, with a visible warning when the index is stale or partial. */
export function IndexNotice({ index }: { index?: IndexView }): React.JSX.Element | null {
  if (!index) return null;
  return (
    <div className="rag-chat__index">
      <p className="rag-chat__index-age">{index.age}</p>
      {index.warnings.map((warning) => (
        <p key={warning} className="rag-chat__index-warning" role="status">
          {warning}
        </p>
      ))}
    </div>
  );
}

/**
 * Draws a single `/query` answer from the `@rag/chat-core` view-model. A refused answer gets a
 * visually and structurally distinct surface (ADR-0008 honesty) - never the normal answer bubble
 * with citations/badges. What to show is decided in `toAnswerView`, not here.
 */
export function AnswerView({ answer, client }: AnswerViewProps): React.JSX.Element {
  const view = toAnswerView(answer);

  if (view.kind === 'refusal') {
    return (
      <div className="rag-chat__refusal" role="status">
        <p className="rag-chat__refusal-title">{view.title}</p>
        <p className="rag-chat__refusal-body">{view.body}</p>
        <IndexNotice index={view.index} />
        <FeedbackControl key={view.traceId} client={client} traceId={view.traceId} />
      </div>
    );
  }

  return (
    <div className="rag-chat__answer">
      <div className="rag-chat__answer-body">
        <ReactMarkdown>{view.body}</ReactMarkdown>
      </div>

      {view.citations.length > 0 && (
        <ol className="rag-chat__citations" aria-label="Citations">
          {view.citations.map((citation) => (
            <CitationCard key={`${view.traceId}-${citation.index}`} citation={citation} />
          ))}
        </ol>
      )}

      <footer className="rag-chat__meta">
        {view.badges.map((badge) => (
          <span
            key={badge.label}
            className={badge.tone === 'trace' ? 'rag-chat__badge rag-chat__badge--trace' : 'rag-chat__badge'}
          >
            {badge.label}
          </span>
        ))}
      </footer>

      <IndexNotice index={view.index} />

      <FeedbackControl key={view.traceId} client={client} traceId={view.traceId} />
    </div>
  );
}
