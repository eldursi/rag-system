# ADR-0024 - Three DynamoDB tables

- **Status:** accepted 2026-12-02; owner-approved implementation, not deployed.
- **Amended 2026-12-03 ([D-268](../decision-log.md#d-268)):** deployed to dev and live-checked on 2026-12-03; only the
  3 tables exist there. Not deployed to production.
- **Decision:** D-268; supersedes ADR-0023 and the lazy conversation-expiry decision in D-180.

## Rule today

The application uses SystemStateTable, ConversationTable and FeedbackTable.
SystemStateTable reuses the existing `FreshnessTable` construct identity and physical table.
It has only `pk`, on-demand billing, production PITR and TTL on `ttl`.
Only counters receive TTL values. Ownership expiry remains separate from physical deletion.

The existing key families remain unchanged:

- `lock#<source>` and `source#<source>`;
- `content-pause` and `spend-stop`;
- `count#<date>`.

Amendment (D-270): the key `notify-cap#<date>` is gone. The feedback email no longer has a daily cap.

Ownership, freshness, and question limits keep separate application components.
IAM restricts each action to its required keys. Freshness commits and conditional ownership release remain atomic.
The D-265 workflows keep their 14 / 5 / 10 responsibilities.

Exact lookup and deterministic related links are retired.
Hybrid retrieval supplies evidence for generation, grounding and citations.
The owner accepts losing aliases that exist only in stripped front matter.
Existing identifier metadata remains available for evaluation drafting. No replacement alias processing is added.
Document checkpoints, versions, pagination and S3 repair information remain durable.

Conversations keep the latest turns (setting `conversationWindowTurns`, default 6, D-273) and expire logically after 24 hours of inactivity.
Reads return no history when `ttl` is expired, missing or invalid.
The Conversation module starts a new session; its next save uses the new session ID.
Physical TTL deletion can occur later. Requests admitted before expiry can finish normally.

Amendment (D-290): an answered turn also stores the passages it cited (key, title, source URI, edit date and text,
no score). Caps: 5 passages per turn, the last 3 answered turns, 60,000 bytes for all sources and 300,000 bytes for
the whole item, in `src/modules/conversation/turn-caps.ts`. The 24 h expiry counts from the latest turn, so an
active conversation can keep a cited passage longer.

Feedback keeps its table, stream, notifications and 30-day TTL.
The writer receives only `PutItem` and stores no source IP.
Query audit IP handling remains unchanged.

## Why

Exact lookup contributes only optional links, with no demonstrated additional MVP value.
Its row ownership, checkpoint fields and repair operations create unnecessary document consistency work.
The operational records already use independent keys and need no secondary indexes.
Conversation and feedback storage preserve existing functionality and distinct data lifetimes.

## Cutover and consequences

The owner approves permanent deletion of ExactIndexTable and CostTable during the future reviewed deployment.
Required spending-stop and counter records must move first. No orphaned tables or compatibility framework remain.
SystemStateTable, ConversationTable and FeedbackTable must keep their resource identities.
Existing development policies delete removed tables; production retention needs an explicit reviewed adjustment.

A 5-table deployment followed the [cutover procedure](../archive/dynamodb-cutover.md) (archived 2026-12-03: only dev had 5 tables).
It accounts for indexing requests, running executions, checkpoint repair and pending feedback notifications.
No deployment, live migration or deletion forms part of local implementation.
