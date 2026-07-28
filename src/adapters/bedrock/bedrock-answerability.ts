// BedrockAnswerability: the production AnswerabilityPort over a Bedrock Converse call (roadmap R1,
// ADR-0008 amendment). A narrow yes/no judge - "does this reply actually answer the question, or is
// it a grounded non-answer?" - so AnswerPolicy can turn a soft "I couldn't find it" into a
// deterministic graceful refusal. This is the classification a top-1 retrieval-score gate can't do
// on this corpus (in/out scores overlap - docs/14 R1).
//
// Invariants: #1 (eu-west-1 client, client.ts), #2 (AWS types confined here), #4 (no throwing across
// the boundary - failures become a typed AnswerabilityError in a Result). FAILS OPEN: a judge error
// returns the typed error, and AnswerPolicy ships the (already grounded) answer rather than refusing
// on a judge outage. Uses the SAME model as generation (MODEL_ARN); a cheaper model (Haiku) is ideal
// once its access is enabled.
import { ConverseCommand, type ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import { ok, err, type Result } from '../../core/result/result.js';
import type { TraceEvent } from '../../core/entities/entities.js';
import { errorMessage, type AnswerabilityError } from '../../core/errors/errors.js';
import type { AnswerabilityDecision, AnswerabilityPort } from '../../modules/ports/answerability-port.js';
import type { AwsSendClient } from '../aws-send-client.js';

export interface BedrockAnswerabilityConfig {
  readonly modelArn: string;
}

// The judge's whole job: distinguish a real answer from a non-answer. Kept deliberately narrow and
// deterministic (temperature 0, tiny output) so it is reliable and cheap. Sentinel-word output, not
// free text, so parsing is unambiguous.
const SYSTEM_PROMPT = [
  'You are a strict classifier. You are given a user QUESTION and an assistant REPLY.',
  'Decide whether the REPLY actually ANSWERS the question with real information, or is a NON-ANSWER',
  '(for example: it says it could not find the information, that the documents/sources do not contain',
  'it, an apology, a refusal, or it is empty).',
  'Respond with EXACTLY ONE WORD: ANSWERED or NO_ANSWER. No punctuation, no explanation.',
].join('\n');

export class BedrockAnswerability implements AnswerabilityPort {
  constructor(
    private readonly client: AwsSendClient,
    private readonly config: BedrockAnswerabilityConfig,
  ) {}

  async assess(query: string, answerText: string): Promise<Result<AnswerabilityDecision, AnswerabilityError>> {
    try {
      const out = (await this.client.send(
        new ConverseCommand({
          modelId: this.config.modelArn,
          system: [{ text: SYSTEM_PROMPT }],
          messages: [{ role: 'user', content: [{ text: `QUESTION:\n${query}\n\nREPLY:\n${answerText}\n\nVerdict:` }] }],
          inferenceConfig: { maxTokens: 8, temperature: 0 },
        }),
      )) as ConverseCommandOutput;

      const verdict = (out.output?.message?.content?.[0]?.text ?? '').trim().toUpperCase();
      // Default toward ANSWERED on an ambiguous verdict: the grounding gate already passed, so we
      // only refuse on an EXPLICIT non-answer signal - never on judge uncertainty (never over-refuse).
      const answerable = !verdict.includes('NO_ANSWER');
      const trace: TraceEvent[] = [{ step: 0, type: 'answerability', detail: verdict || 'empty' }];
      return ok({ answerable, trace });
    } catch (e) {
      // Fail open: return the typed error; AnswerPolicy ignores it toward answering (the grounding
      // gate is the primary honesty control, not this judge).
      return err({ kind: 'answerability/backend-unavailable', message: errorMessage(e) });
    }
  }
}
