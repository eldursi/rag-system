// Shared Bedrock→RetrievalError mapping used by every AnswerGenerationPort production adapter
// (bedrock-retrieval.ts, s3-vectors-retrieval.ts) and the Knowledge Base retrieval module, so the Router's fail-soft policy sees one
// failure vocabulary regardless of engine (invariant #4 - no throwing across the boundary).
//
// The kind split matters (Codex review 2026-06-22):
//  - transient (timeout, throttling, internal, dependency, bad-gateway, network) → degradable;
//  - permanent (AccessDenied = IAM, ResourceNotFound = wrong KB id, quota) → SURFACE, never degrade;
//  - invalid-query (ValidationException = our query shaping) → SURFACE.
import { errorMessage, type RetrievalError } from '../../core/errors/errors.js';

export function toRetrievalError(e: unknown): RetrievalError {
  const name = (e as { name?: string } | null)?.name ?? '';
  const message = errorMessage(e);
  if (name === 'ValidationException') return { kind: 'retrieval/invalid-query', message };
  // Permanent (config/permission/quota): must NOT be masked by exact-tier fail-soft. Quota
  // exhaustion is persistent under load, not a transient blip, so it surfaces (Codex full review).
  if (
    name === 'AccessDeniedException' ||
    name === 'ResourceNotFoundException' ||
    name === 'ServiceQuotaExceededException'
  ) {
    return { kind: 'retrieval/permanent', message };
  }
  if (/timeout/i.test(name)) return { kind: 'retrieval/timeout', message };
  // ThrottlingException, InternalServerException, DependencyFailedException, BadGatewayException,
  // network errors, … → transient (safe to fail soft on the exact tier).
  return { kind: 'retrieval/backend-unavailable', message };
}
