export { RagClient } from './client.js';
export type { RagClientOptions, RagQueryOptions, RagRequestOptions } from './client.js';
export {
  RAG_CANCEL_ABORT_REASON,
  RAG_ERROR_KIND,
  RAG_QUERY_TIMEOUT_MS,
  RAG_TIMEOUT_ABORT_REASON,
  isRagAbortError,
  ragErrorMessage,
} from './errors.js';
export type { RagClientErrorKind } from './errors.js';
export { RAG_LANES, laneLabel } from './types.js';
export type {
  FeedbackVerdict,
  RagAnswer,
  RagLane,
  RagCitation,
  RagError,
  RagFeedbackInput,
  RagFeedbackResult,
  RagResult,
} from './types.js';
