// Bedrock client factories. AWS SDK types live ONLY in adapters (AGENTS.md rule 3). Region and
// the one-attempt retry budget come from aws-client-config.ts (rule 1, ADR-0007); callers may
// still inject their own client (e.g. tests pass a mock).
import { BedrockAgentRuntimeClient } from '@aws-sdk/client-bedrock-agent-runtime';
import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { AWS_REGION, MAX_ATTEMPTS_PER_APPLICATION_EXECUTION } from '../aws-client-config.js';

// Agent-runtime client: Retrieve + AgenticRetrieveStream (used by BedrockRetrieval).
export function makeBedrockAgentRuntimeClient(): BedrockAgentRuntimeClient {
  return new BedrockAgentRuntimeClient({
    region: AWS_REGION,
    maxAttempts: MAX_ATTEMPTS_PER_APPLICATION_EXECUTION,
  });
}

// Runtime client: ApplyGuardrail (used by GuardrailsGrounding). A different SDK package/client
// from the agent-runtime one above, hence a separate factory.
export function makeBedrockRuntimeClient(): BedrockRuntimeClient {
  return new BedrockRuntimeClient({
    region: AWS_REGION,
    maxAttempts: MAX_ATTEMPTS_PER_APPLICATION_EXECUTION,
  });
}
