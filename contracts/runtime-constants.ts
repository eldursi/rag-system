// Values the query Lambda code and the infra both need: storage keys and runtime facts. Each has
// 1 home here, so synth never loads Lambda code (tests/architecture/no-aws-in-core.architecture.test.ts)
// and a copy cannot drift (tests/one-home-constants.test.ts). Pure: no AWS SDK, no CDK.

// The Rerank Region: the one exception to eu-west-1. Bedrock Rerank exists in the EU only in
// eu-central-1 (https://docs.aws.amazon.com/bedrock/latest/userguide/rerank-supported.html; D-56, D-111).
// The Rerank client calls it; infra/deployment-config.ts refuses a reranker ARN in another Region.
export const RERANK_REGION = 'eu-central-1';

// Control-table and cost-table keys.
// The Spend stop item: the Budget watcher writes it, DynamoCostGuard reads it.
export const SPEND_STOP_KEY = 'spend-stop';
// The Content pause item: scripts/content-pause.ts writes it, DynamoFreshnessCheck reads it.
export const CONTENT_PAUSE_KEY = 'content-pause';
// The feedback-email counter items `notify-cap#<UTC date>`: DynamoNotifyCap writes them; the
// notifier role may write no other key.
export const NOTIFY_CAP_KEY_PREFIX = 'notify-cap#';
// At most 25 feedback emails per UTC day, an owner decision (env `FEEDBACK_NOTIFY_DAILY_MAX`).
export const DEFAULT_FEEDBACK_NOTIFY_DAILY_MAX = 25;

// The vector index. CANNOT CHANGE IN PLACE (D-22): the dimension is fixed at index creation.
// The embedding dimension: Titan Text Embeddings V2's default output, used by the index and the
// hybrid retrieval's query embedding.
export const EMBEDDING_DIMENSIONS = 1024;
// The KB's chunk-text metadata key, made full-text searchable for hybrid search (D-180).
export const TEXT_KEY = 'AMAZON_BEDROCK_TEXT';
