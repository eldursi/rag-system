# ADR-0024 - Three DynamoDB tables

- **Status:** accepted; deployed to dev, where only the 3 tables exist; not deployed to production
- **Date:** 2026-12-03
- **Decision:** The application stores its data in 3 DynamoDB tables: SystemStateTable, ConversationTable and FeedbackTable.
- **Decided by:** owner

## Context

DynamoDB is the AWS key-value database. The system keeps 3 kinds of data in it, and each kind has its own
lifetime:

- Operational records: ingestion locks, per-source freshness, the content pause, the spend stop and the
  daily question counters. These use independent keys and need no secondary indexes.
- Conversations: the latest turns of each chat session, which expire after 24 hours of inactivity.
- Feedback: user feedback, which a stream turns into notifications and which expires after 30 days.

Exact lookup (finding a document by its identifier) and deterministic related links would need a fourth
table. They contribute only optional links, and the MVP has no demonstrated need for them. Their row
ownership, checkpoint fields and repair operations create document consistency work that the product does
not need. Hybrid retrieval already supplies the evidence for generation, grounding and citations.

## Decision

The application uses 3 tables, and each keeps its resource identity:

- **SystemStateTable** reuses the `FreshnessTable` construct identity and physical table. It has only `pk`,
  on-demand billing, point-in-time recovery (PITR) in production and a time-to-live (TTL) on `ttl`. Only
  counters receive TTL values. Ownership expiry is separate from physical deletion. Its key families are:
  - `lock#<source>` and `source#<source>`
  - `content-pause` and `spend-stop`
  - `count#<date>`
- **ConversationTable** keeps the latest turns of a session (setting `conversationWindowTurns`, default 6),
  and the session expires logically after 24 hours of inactivity. Reads return no history when `ttl` is
  expired, missing or invalid. The Conversation module then starts a new session, and its next save uses the
  new session ID. Physical TTL deletion can occur later. Requests admitted before expiry can finish
  normally.
- **FeedbackTable** keeps its stream, its notifications and a 30-day TTL. The writer receives only
  `PutItem` and stores no source IP. Query audit IP handling is unchanged. The feedback email has no daily
  cap.

An answered turn also stores the passages it cited: key, title, source URI, edit date and text, with no
score. The caps are 5 passages per turn, the last 3 answered turns, 60,000 bytes for all sources and
300,000 bytes for the whole item, in `src/modules/conversation/turn-caps.ts`. The 24-hour expiry counts
from the latest turn, so an active conversation can keep a cited passage longer.

Ownership, freshness and question limits are separate application components. IAM restricts each action to
its required keys. Freshness commits and conditional ownership release are atomic. The workflows of D-265
keep their 14 / 5 / 10 responsibilities.

Exact lookup and deterministic related links do not exist. The owner accepts the loss of aliases that exist
only in stripped front matter. Existing identifier metadata stays available for evaluation drafting, and no
alias processing replaces it. Document checkpoints, versions, pagination and S3 repair information stay
durable.

The deployment rules for these tables:

- The owner approves permanent deletion of ExactIndexTable and CostTable in the reviewed deployment.
  Required spending-stop and counter records must move first. No orphaned tables and no compatibility
  framework remain.
- Development policies delete removed tables. Production retention needs an explicit reviewed adjustment.
- A deployment of the 5-table layout follows the [cutover procedure](../archive/dynamodb-cutover.md). It
  accounts for indexing requests, running executions, checkpoint repair and pending feedback
  notifications.
- Local implementation includes no deployment, no data move and no table deletion.

We considered a fourth table for exact lookup. We did not choose it because it serves only optional links
and adds consistency and repair work.

## Consequences

- Document consistency work is smaller: no row ownership, checkpoint fields or repair operations for exact
  lookup.
- Users cannot find a document through an alias that exists only in stripped front matter.
- Conversation and feedback keep their separate lifetimes. An active conversation can keep a cited
  passage longer than 24 hours.
- A production deployment needs a reviewed retention adjustment and a record move before the old tables are
  deleted.
- We revisit this decision if exact lookup or related links show product value, or if a data kind needs a
  secondary index.
