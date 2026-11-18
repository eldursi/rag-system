// FakeAnswerGeneration adapter: a canned Draft behind AnswerGenerationPort, so Router and
// AnswerPolicy tests stay independent of Bedrock.
import { ok, type Result } from '../../core/result/result.js';
import type { Draft, Query } from '../../core/entities/entities.js';
import type { RetrievalError } from '../../core/errors/errors.js';
import type { AnswerGenerationPort } from '../../modules/ports/answer-generation-port.js';

// In-memory fake (a test double, NOT a production adapter - ADR-0012). Returns a canned Draft so
// the Router / AnswerPolicy can be exercised with zero AWS (ADR-0013).
export class FakeAnswerGeneration implements AnswerGenerationPort {
  constructor(private readonly canned: Draft = FakeAnswerGeneration.defaultDraft()) {}

  async generate(_query: Query): Promise<Result<Draft, RetrievalError>> {
    return ok(this.canned);
  }

  // A valid cited Draft, so C1-style checks run even when a test supplies nothing.
  static defaultDraft(): Draft {
    return {
      text: 'Logs are retained for 90 days.',
      evidence: {
        passages: [
          {
            text: 'Logs are retained for 90 days.',
            title: 'Logging Policy',
            sourceUri: 's3://docs/logging.md',
            key: 'logging.md',
          },
        ],
        citations: [{ startIndex: 0, endIndex: 20, passageRef: 0 }],
      },
      retrievalTrace: [{ key: 'logging.md', cited: true }],
    };
  }
}
