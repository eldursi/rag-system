// Bedrock client factories (region and retry budget from aws-client-config.ts).
import { BedrockAgentRuntimeClient } from '@aws-sdk/client-bedrock-agent-runtime';
import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { AWS_REGION, MAX_ATTEMPTS_PER_APPLICATION_EXECUTION } from '../aws-client-config.js';

// Agent-runtime client: the KB Retrieve (ConverseGeneration in mode semantic).
export function makeBedrockAgentRuntimeClient(): BedrockAgentRuntimeClient {
  return new BedrockAgentRuntimeClient({
    region: AWS_REGION,
    maxAttempts: MAX_ATTEMPTS_PER_APPLICATION_EXECUTION,
  });
}

// The one exception to the eu-west-1 region: Bedrock Rerank exists in the EU only in
// eu-central-1 (https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html), an
// allowed EU region in infra/model-region-check.ts. Used only by the Converse implementation's Rerank step.
export const RERANK_REGION = 'eu-central-1';

export function makeBedrockRerankClient(): BedrockAgentRuntimeClient {
  return new BedrockAgentRuntimeClient({
    region: RERANK_REGION,
    maxAttempts: MAX_ATTEMPTS_PER_APPLICATION_EXECUTION,
  });
}

// Runtime client: Converse, the hybrid embedding, ApplyGuardrail and the non-answer check.
export function makeBedrockRuntimeClient(): BedrockRuntimeClient {
  return new BedrockRuntimeClient({
    region: AWS_REGION,
    maxAttempts: MAX_ATTEMPTS_PER_APPLICATION_EXECUTION,
  });
}
