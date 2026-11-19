// Bedrock client factories. AWS SDK types live ONLY in adapters (AGENTS.md rule 3). Region and
// the one-attempt retry budget come from aws-client-config.ts (rule 1, ADR-0007); callers may
// still inject their own client (e.g. tests pass a mock).
import { BedrockAgentRuntimeClient } from '@aws-sdk/client-bedrock-agent-runtime';
import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { AWS_REGION, MAX_ATTEMPTS_PER_APPLICATION_EXECUTION } from '../aws-client-config.js';

// Agent-runtime client: Retrieve + RetrieveAndGenerate (S3VectorsRetrieval, ConverseGeneration).
export function makeBedrockAgentRuntimeClient(): BedrockAgentRuntimeClient {
  return new BedrockAgentRuntimeClient({
    region: AWS_REGION,
    maxAttempts: MAX_ATTEMPTS_PER_APPLICATION_EXECUTION,
  });
}

// The one exception to rule 1's region (ticket 16, D-100): Bedrock Rerank exists in the EU only in
// eu-central-1 (https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html), an
// allowed EU region in infra/model-residency.ts. Used only by the Converse adapter's Rerank step.
export const RERANK_REGION = 'eu-central-1';

export function makeBedrockRerankClient(): BedrockAgentRuntimeClient {
  return new BedrockAgentRuntimeClient({
    region: RERANK_REGION,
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
