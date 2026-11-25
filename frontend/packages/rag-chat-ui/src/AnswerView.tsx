// Draws one answer from `toAnswerView` (D-60) for both surfaces.
// Must not decide wording; that is `rag-chat-core`.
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
 * with citations. What to show is decided in `toAnswerView`, not here.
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

      {view.related.length > 0 && (
        <div className="rag-chat__related">
          <p className="rag-chat__related-title" id={`${view.traceId}-related`}>
            Related pages
          </p>
          <ul aria-labelledby={`${view.traceId}-related`}>
            {view.related.map((link) => (
              <li key={`${view.traceId}-${link.label}-${link.href}`}>
                {link.href ? (
                  <a href={link.href} target="_blank" rel="noopener noreferrer">
                    {link.label}
                  </a>
                ) : (
                  link.label
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <IndexNotice index={view.index} />

      <FeedbackControl key={view.traceId} client={client} traceId={view.traceId} />
    </div>
  );
}
