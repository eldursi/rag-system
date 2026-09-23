// Bedrock client factories. AWS SDK types live ONLY in adapters (invariant #2). Region is pinned
// to eu-west-1 (invariant #1) so a misconfigured env cannot send traffic to another region;
// callers may still inject their own client (e.g. tests pass a mock).
import { BedrockAgentRuntimeClient } from '@aws-sdk/client-bedrock-agent-runtime';
import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';

export const BEDROCK_REGION = 'eu-west-1'; // invariant #1: eu-west-1 only
// P2: one cost-guarded execution gets one model/guardrail SDK attempt. A caller retry becomes a
// fresh, separately counted admission; hidden SDK retries must not create unseen model attempts.
export const MAX_ATTEMPTS_PER_APPLICATION_EXECUTION = 1;

// Agent-runtime client: Retrieve + AgenticRetrieveStream (used by BedrockRetrieval).
export function makeBedrockAgentRuntimeClient(): BedrockAgentRuntimeClient {
  return new BedrockAgentRuntimeClient({
    region: BEDROCK_REGION,
    maxAttempts: MAX_ATTEMPTS_PER_APPLICATION_EXECUTION,
  });
}

// Runtime client: ApplyGuardrail (used by GuardrailsGrounding). A different SDK package/client
// from the agent-runtime one above, hence a separate factory.
export function makeBedrockRuntimeClient(): BedrockRuntimeClient {
  return new BedrockRuntimeClient({
    region: BEDROCK_REGION,
    maxAttempts: MAX_ATTEMPTS_PER_APPLICATION_EXECUTION,
  });
}
