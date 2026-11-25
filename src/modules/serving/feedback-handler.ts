// Feedback handler module: transport-agnostic /feedback logic (AWS-free). Validates a user's verdict
// on an answer and records it through FeedbackPort for the eval-harvesting loop (ADR-0002). The
// API Gateway Lambda adapter owns HTTP parsing (ADR-0019: no IP allowlist); this owns validation
// + response shaping. No AWS types here (AGENTS.md rule 3).
import { FEEDBACK_CATEGORIES, type FeedbackCategory, type FeedbackPort, type FeedbackVerdict } from '../ports/feedback-port.js';

// Bound on the optional comment: defence-in-depth on the no-auth, public endpoint (a huge
// body would flow into DynamoDB). Generous for a real note, well under the DynamoDB 400 KB item cap.
const MAX_COMMENT_CHARS = 2000;

// Bound on traceId: it is the DynamoDB partition key (dynamo-feedback), whose value is hard-capped
// at 2048 bytes - an over-long traceId would fail the write as a 502 instead of a clean 400. A real
// traceId is a UUID-length id (~36 chars); 256 mirrors the /query idempotency-key cap and is ample.
const MAX_TRACE_ID_CHARS = 256;

export interface FeedbackRequest {
  readonly traceId: string;
  readonly verdict: FeedbackVerdict;
  readonly category?: FeedbackCategory;
  readonly comment?: string;
  readonly sourceIp?: string;
}

export interface FeedbackResponse {
  readonly status: number;
  readonly body: { ok: true } | { error: string };
}

function isVerdict(v: unknown): v is FeedbackVerdict {
  return v === 'up' || v === 'down';
}

function isCategory(v: unknown): v is FeedbackCategory {
  return typeof v === 'string' && (FEEDBACK_CATEGORIES as readonly string[]).includes(v);
}

// Records one feedback verdict. 400 on a malformed request (no traceId, bad verdict, unknown
// category, a category on an up-vote, over-long comment); 502 if the store is unavailable; 200 on
// success. Feedback never blocks or alters an answer, so failures here are isolated to this endpoint.
export async function handleFeedback(req: FeedbackRequest, feedback: FeedbackPort): Promise<FeedbackResponse> {
  if (typeof req.traceId !== 'string' || req.traceId.trim() === '') {
    return { status: 400, body: { error: 'traceId is required' } };
  }
  if (req.traceId.length > MAX_TRACE_ID_CHARS) {
    return { status: 400, body: { error: `traceId must be <= ${MAX_TRACE_ID_CHARS} chars` } };
  }
  if (!isVerdict(req.verdict)) {
    return { status: 400, body: { error: "verdict must be 'up' or 'down'" } };
  }
  if (req.category !== undefined) {
    if (!isCategory(req.category)) {
      return { status: 400, body: { error: `category must be one of ${FEEDBACK_CATEGORIES.join(', ')}` } };
    }
    if (req.verdict !== 'down') {
      return { status: 400, body: { error: "category is only allowed with verdict 'down'" } };
    }
  }
  if (req.comment !== undefined && (typeof req.comment !== 'string' || req.comment.length > MAX_COMMENT_CHARS)) {
    return { status: 400, body: { error: `comment must be a string <= ${MAX_COMMENT_CHARS} chars` } };
  }

  const recorded = await feedback.record({
    traceId: req.traceId,
    verdict: req.verdict,
    ...(req.category ? { category: req.category } : {}),
    ...(req.comment ? { comment: req.comment } : {}),
    ...(req.sourceIp ? { sourceIp: req.sourceIp } : {}),
    timestamp: new Date().toISOString(),
  });

  if (!recorded.ok) return { status: 502, body: { error: 'could not record feedback' } };
  return { status: 200, body: { ok: true } };
}
