import ReactMarkdown from 'react-markdown';
import type { RagAnswer, RagClient } from '@rag/chat-core';
import { CitationCard } from './CitationCard.js';
import { FeedbackControl } from './FeedbackControl.js';

export interface AnswerViewProps {
  answer: RagAnswer;
  client: RagClient;
}

/**
 * Renders a single `/query` answer. A refused answer gets a visually and
 * structurally distinct surface (ADR-0008 honesty) — never the normal
 * answer bubble with citations/badges.
 */
export function AnswerView({ answer, client }: AnswerViewProps): React.JSX.Element {
  if (answer.refused) {
    return (
      <div className="rag-chat__refusal" role="status">
        <p className="rag-chat__refusal-title">Couldn&apos;t find a grounded answer</p>
        <p className="rag-chat__refusal-body">
          {answer.answer || 'This question could not be answered from the indexed corpus.'}
        </p>
        <FeedbackControl key={answer.traceId} client={client} traceId={answer.traceId} />
      </div>
    );
  }

  return (
    <div className="rag-chat__answer">
      <div className="rag-chat__answer-body">
        <ReactMarkdown>{answer.answer}</ReactMarkdown>
      </div>

      {answer.citations.length > 0 && (
        <ol className="rag-chat__citations" aria-label="Citations">
          {answer.citations.map((citation, index) => (
            <CitationCard key={`${answer.traceId}-${index}`} index={index + 1} citation={citation} />
          ))}
        </ol>
      )}

      <footer className="rag-chat__meta">
        {answer.degraded && (
          <span className="rag-chat__badge rag-chat__badge--degraded">degraded</span>
        )}
        <span className="rag-chat__badge">{answer.lane}</span>
        <span className="rag-chat__badge">{answer.contextUsagePercent}% context</span>
        <span className="rag-chat__badge">{answer.latencyMs}ms</span>
        <span className="rag-chat__badge rag-chat__badge--trace">trace: {answer.traceId}</span>
      </footer>

      <FeedbackControl key={answer.traceId} client={client} traceId={answer.traceId} />
    </div>
  );
}
