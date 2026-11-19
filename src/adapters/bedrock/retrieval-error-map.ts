// Shared Bedrock→RetrievalError mapping used by every AnswerGenerationPort production adapter
// (s3-vectors-retrieval.ts, converse-generation.ts) and the Knowledge Base retrieval module, so every
// engine reports one failure vocabulary (AGENTS.md rule 4 - no throwing across the boundary).
//
// The split names the failure for the audit record and the operator only; no path degrades (D-53):
//  - transient (timeout, throttling, internal, dependency, bad-gateway, network);
//  - permanent (access denied or a Legacy model = IAM/config, ResourceNotFound = wrong KB id, quota);
//  - invalid-query (ValidationException = our query shaping).
import { errorMessage, type RetrievalError } from '../../core/errors/errors.js';

// Bedrock refuses a Legacy model with "Access denied. This Model is marked by provider as Legacy",
// and RetrieveAndGenerate reports it under a ValidationException name (dev deploy, D-86).
const PROVIDER_REFUSAL = /marked by provider as legacy/i;

// Maps a thrown Bedrock SDK error to a RetrievalError kind; never throws.
export function toRetrievalError(e: unknown): RetrievalError {
  const name = (e as { name?: string } | null)?.name ?? '';
  const message = errorMessage(e);
  // Permanent (config/permission/quota): the operator must change config. Quota exhaustion is
  // persistent under load, not a transient blip, so it is permanent too.
  if (
    /AccessDenied/i.test(name) ||
    name === 'ResourceNotFoundException' ||
    name === 'ServiceQuotaExceededException' ||
    (name === 'ValidationException' && PROVIDER_REFUSAL.test(message))
  ) {
    return { kind: 'retrieval/permanent', message };
  }
  if (name === 'ValidationException') return { kind: 'retrieval/invalid-query', message };
  if (/timeout/i.test(name)) return { kind: 'retrieval/timeout', message };
  // ThrottlingException, InternalServerException, DependencyFailedException, BadGatewayException,
  // network errors, … → transient (a retry may succeed).
  return { kind: 'retrieval/backend-unavailable', message };
}
