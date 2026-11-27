// What both generation adapters (ConverseGeneration, S3VectorsRetrieval) share.
import type { Draft, TraceEvent } from '../../core/entities/entities.js';

// Bedrock's rule for a `sessionId`: 2 to 100 characters of `[0-9a-zA-Z._:-]` (RetrieveAndGenerate
// API reference). An id outside it would only come back as a ValidationException, so it is never
// sent. ConverseGeneration applies the same rule to its own session ids.
export const BEDROCK_SESSION_ID = /^[0-9a-zA-Z._:-]{2,100}$/;

// The text returned in place of an answer when the input-output guardrail blocks the question: its
// `blockedInputMessaging` in infra/constructs/query-api-construct.ts. RetrieveAndGenerate returns no
// guardrail assessment, so this text is its only sign of an input block.
// tests/fitness/guardrail-version.fitness.test.ts pins the 2 strings equal.
export const IO_GUARDRAIL_BLOCKED_INPUT_MESSAGE = 'This request cannot be processed.';

// The refusal-eligible Draft: no text, no Evidence, and a trace that names the reason.
export function emptyDraft(trace: TraceEvent[], retrievalTrace: Draft['retrievalTrace'] = [], guardrailBlocked = false): Draft {
  return { text: '', evidence: { passages: [], citations: [], trace, ...(guardrailBlocked ? { guardrailBlocked } : {}) }, retrievalTrace };
}
