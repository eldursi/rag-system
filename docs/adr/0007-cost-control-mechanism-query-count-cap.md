# Cost-control mechanism: real-time org-wide query-count cap + kill-switch + Budgets alarm

Builds on ADR-0005 (org-wide only) and ADR-0006 (`MANAGED` agentic uses flat API pricing; the working `$0.006/query` estimate assumes about two underlying retrieves). Because per-query cost on the expected `MANAGED` path is likely small, the cost guard's job is **runaway/abuse protection**, not defending a fragile budget. So we choose the simplest mechanism that gives a real-time hard stop.

**Decision - three layers, no per-call cost reserve/reconcile:**
1. **Real-time org-wide daily query-count cap** - a single DynamoDB counter, atomically incremented per agentic call, rejecting when over a daily limit. Set **generously above normal use**: expected ~500 agentic queries/day ⇒ cap **~2,000/day**, so real users never hit it but a runaway loop trips in seconds.
2. **Kill-switch** - a flag the Cost Guard checks before every agentic call; flips agentic calls off immediately (manual, or auto via layer 3). *(Implemented as a DynamoDB item - see the update note below - not an SSM parameter; `/rag/kill-switch` is kept only as the conceptual admin handle.)*
3. **Daily AWS Budgets alarm** - ~£40/day (≈2× expected) → SNS → circuit-breaker Lambda → flips the kill-switch. A money backstop for the lagging-but-authoritative actual spend.

**Update (2026-06-22, implemented - kill-switch substrate = DynamoDB, not SSM):** the shipped `DynamoCostGuard` realises the kill-switch as a **DynamoDB item** (`pk='killswitch'`, attribute `engaged`) checked via a `ConditionCheck` in the **same atomic `TransactWrite`** as the counter increment, rather than a separate SSM parameter read. **Why:** it makes "kill-switch off AND under cap THEN increment" a single race-free transaction (an SSM read followed by a Dynamo write is two steps with a TOCTOU gap), needs one round-trip and one IAM grant, and keeps the whole cost decision in one place. **Trade-off:** ops flip the switch by writing the DynamoDB item (a tiny admin script / console edit) instead of `aws ssm put-parameter`; acceptable. The layer-3 circuit-breaker Lambda flips that item's `engaged` attribute. This update supersedes the "SSM parameter" wording in layer 2.

**Explicitly dropped for MVP:** per-call **reserve-worst-case-cost / reconcile-actual**. For the `MANAGED` baseline, a query-count cap is simpler and gives an immediate ceiling. (If the measured comparison lands on `CUSTOM`-capable at roughly `$0.068/query`, revisit - a cost-based reserve may then be worth it.)

**Consequences:**
- `CostGuardPort`'s **interface collapses to a single domain-specific call** - `authorizeAgenticCall(idempotencyKey) -> Allowed | Blocked{reason}` (ADR-0012) - an atomic check-and-increment against the daily cap, **not** `reserve`/`reconcile` (that two-method shape was vestigial once per-call cost stopped varying). `maxAgentIteration` still bounds each call. *(Corrects the earlier "keeps its shape" wording - the shape changes; the mechanism is the query-count cap.)*
- The domain `Reservation` concept becomes an **org-wide query-count increment**, not a per-call cost reservation.
- Layers are independent: the query-count cap stops volume runaways in real time; Budgets+kill-switch catches cost anomalies (e.g. an accidental `CUSTOM` model swap) even if volume looks normal.
