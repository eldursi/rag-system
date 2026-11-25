// The base `@rag/chat-core` entry point: client, wire types and answer view-model, with no React.
// Must stay one of only 2 entry points (with `./react`): the plugin vendors chat-core by rewriting
// exactly those 2 specifiers (D-30).
export { toAnswerView, toCitationView, toErrorView, toIndexView } from './answer-view.js';
export type {
  AnswerViewModel,
  CitationView,
  ErrorView,
  GroundedAnswerView,
  IndexView,
  RefusalView,
  RelatedLinkView,
} from './answer-view.js';
export { isHttpUrl } from './citation-view.js';
export { RagClient } from './client.js';
export { NEW_CONVERSATION, addTurn } from './conversation.js';
export type { RagConversation, RagTurn } from './conversation.js';
export { isSubmitKey } from './submit-key.js';
export type { SubmitKeyInput } from './submit-key.js';
export type { RagClientOptions, RagQueryOptions, RagRequestOptions } from './client.js';
export {
  RAG_CANCEL_ABORT_REASON,
  RAG_ERROR_KIND,
  RAG_QUERY_TIMEOUT_MS,
  RAG_TIMEOUT_ABORT_REASON,
  ragErrorMessage,
} from './errors.js';
export type { RagClientErrorKind } from './errors.js';
export {
  FEEDBACK_CATEGORIES,
  GUARDRAIL_BLOCK_TEXT,
  RAG_BACKEND_ERROR_KINDS,
  RAG_INDEX_FIELDS,
  RAG_LANES,
  errorTitle,
  errorTone,
  feedbackCategoryLabel,
  laneLabel,
} from './types.js';
export type {
  FeedbackCategory,
  FeedbackVerdict,
  RagAnswer,
  RagErrorKind,
  RagErrorTone,
  RagLane,
  RagCitation,
  RagError,
  RagIndexStatus,
  RagFeedbackInput,
  RagFeedbackResult,
  RagResult,
} from './types.js';
