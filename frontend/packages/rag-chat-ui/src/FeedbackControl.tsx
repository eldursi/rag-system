// The thumbs-up / report-a-problem control under an answer, on `useRagFeedback`.
// The only copy: the Backstage plugin renders this one too (ticket 19).
import { useState, type FormEvent } from 'react';
import type { RagClient } from '@rag/chat-core';
import { useRagFeedback } from '@rag/chat-core/react';

export interface FeedbackControlProps {
  client: RagClient;
  traceId: string;
}

/**
 * The "report a problem" control. 👍 submits verdict
 * 'up' immediately; 👎 / "Report a problem" reveals a short comment
 * textarea whose Submit posts verdict 'down' with the comment. Either path
 * ends in a "Thanks — reported" confirmation.
 */
export function FeedbackControl({ client, traceId }: FeedbackControlProps): React.JSX.Element {
  const { submit, state } = useRagFeedback(client);
  const [reportOpen, setReportOpen] = useState(false);
  const [comment, setComment] = useState('');

  const handleUp = (): void => {
    void submit({ traceId, verdict: 'up' });
  };

  const handleReportSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void submit({ traceId, verdict: 'down', comment: comment.trim() || undefined });
  };

  if (state === 'sent') {
    return (
      <p className="rag-chat__feedback-confirmation" role="status">
        Thanks — reported
      </p>
    );
  }

  return (
    <div className="rag-chat__feedback">
      {!reportOpen && (
        <div className="rag-chat__feedback-buttons">
          <button
            type="button"
            className="rag-chat__feedback-button"
            onClick={handleUp}
            disabled={state === 'sending'}
            aria-label="This answer was helpful"
          >
            <span aria-hidden="true">👍</span>
          </button>
          <button
            type="button"
            className="rag-chat__feedback-button"
            onClick={() => setReportOpen(true)}
            disabled={state === 'sending'}
            aria-label="Report a problem with this answer"
          >
            <span aria-hidden="true">👎</span> Report a problem
          </button>
        </div>
      )}
      {reportOpen && (
        <form className="rag-chat__feedback-report" onSubmit={handleReportSubmit}>
          <label htmlFor={`rag-chat-feedback-comment-${traceId}`}>What went wrong?</label>
          <textarea
            id={`rag-chat-feedback-comment-${traceId}`}
            className="rag-chat__feedback-textarea"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={2}
            placeholder="Optional details..."
          />
          <div className="rag-chat__feedback-report-actions">
            <button type="submit" disabled={state === 'sending'}>
              Submit
            </button>
            <button type="button" onClick={() => setReportOpen(false)} disabled={state === 'sending'}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {state === 'error' && (
        <p className="rag-chat__feedback-error" role="alert">
          Couldn&apos;t submit feedback. Please try again.
        </p>
      )}
    </div>
  );
}
