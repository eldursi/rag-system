// The base `@rag/chat-core` entry point: client, wire types and answer view-model, with no React.
// It and `./react` are the only 2 entry points: `vendor-shared.mjs` in the Backstage plugin
// rewrites exactly those 2 specifiers.
export { toAnswerView, toErrorView } from './answer-view.js';
export type {
  AnswerViewModel,
  CitationView,
  ErrorView,
  GroundedAnswerView,
  IndexView,
  RefusalView,
  RelatedLinkView,
} from './answer-view.js';
export { RagClient } from './client.js';
export type { RagConversation, RagTurn } from './conversation.js';
export { isSubmitKey } from './submit-key.js';
export type { SubmitKeyInput } from './submit-key.js';
export type { RagApiBaseUrl, RagClientOptions, RagQueryOptions, RagRequestOptions } from './client.js';
export {
  RAG_CANCEL_ABORT_REASON,
  RAG_ERROR_KIND,
  RAG_QUERY_TIMEOUT_MS,
  ragErrorMessage,
} from './errors.js';
export type { RagClientErrorKind } from './errors.js';
export {
  FEEDBACK_CATEGORIES,
  GUARDRAIL_BLOCK_TEXT,
  errorTitle,
  errorTone,
  feedbackCategoryLabel,
} from './types.js';
export type {
  FeedbackCategory,
  FeedbackVerdict,
  RagAnswer,
  RagErrorKind,
  RagErrorTone,
  RagCitation,
  RagError,
  RagIndexStatus,
  RagFeedbackInput,
  RagFeedbackResult,
  RagRelatedLink,
  RagResult,
} from './types.js';
