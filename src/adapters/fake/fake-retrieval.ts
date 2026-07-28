// FakeRetrieval adapter: simulates Managed KB retrieval behind RetrievalPort. It provides
// canned evidence so Router and AnswerPolicy tests stay independent of Bedrock.
import { ok, type Result } from '../../core/result/result.js';
import type { Evidence, Query, RetrievalMode } from '../../core/entities/entities.js';
import type { RetrievalError } from '../../core/errors/errors.js';
import type { RetrievalPort } from '../../modules/ports/retrieval-port.js';

// In-memory fake (a test double, NOT a production adapter - ADR-0012). Returns canned
// evidence so the Router / AnswerPolicy can be exercised with zero AWS (ADR-0013).
export class FakeRetrieval implements RetrievalPort {
  // Allows tests to override evidence while defaulting to a valid cited passage for broad
  // end-to-end fake routing coverage.
  constructor(private readonly canned: Evidence = FakeRetrieval.defaultEvidence()) {}

  // Returns canned evidence for any query/mode, because these tests validate orchestration
  // contracts rather than Bedrock ranking behavior.
  async retrieve(_query: Query, _mode: RetrievalMode): Promise<Result<Evidence, RetrievalError>> {
    return ok(this.canned);
  }

  // Provides a valid default Evidence object with non-empty citation spans so C1-style checks
  // can run even when tests do not supply custom passages.
  static defaultEvidence(): Evidence {
    return {
      passages: [
        { text: 'Logs are retained for 90 days.', title: 'Logging Policy', sourceUri: 's3://docs/logging.md' },
      ],
      citations: [{ startIndex: 0, endIndex: 20, passageRef: 0 }],
    };
  }
}
