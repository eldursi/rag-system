# No SSO for MVP; `/query` gated by REST API IP allowlist

> **Superseded by [ADR-0019](0019-public-unauthenticated-query-api-no-ip-allowlist.md) (2026-11-18).** The IP allowlist is removed; this page is kept as history.

The original docs put **company SSO** in front of `/query`. Its stated job was *"caller identity for cost/rate-limiting"* - i.e. per-team cost attribution. **ADR-0005 removed per-team cost** (org-wide cap only), and **ADR-0010 requires the indexed corpus to be employee-readable**, so there is **no MVP doc-level ACL** need. Both original SSO justifications are therefore gone for the MVP.

**Decision:** MVP has **no per-user authentication** on `/query`. Access is gated by an **IP allowlist** (office / VPN CIDR ranges) at the edge. No IdP integration, no user management.

**Mechanism (corrected):** use an API Gateway **REST API** with an API Gateway **resource policy** that allows only the office/VPN CIDR ranges (for example, an explicit deny with `NotIpAddress` on `aws:SourceIp`, including IPv6 ranges if clients can use IPv6). Do **not** use the prior `HTTP API + WAF IP-set` design: HTTP APIs do not support resource policies, and AWS WAF support applies to API Gateway REST APIs, not HTTP APIs. No WAF is required for the MVP IP gate.

**Why not public:** the system answers from the **internal** corpus (GitLab, Confluence, Jira - including runbooks and security/compliance docs). A public unauthenticated endpoint would let anyone on the internet extract internal company information with grounded citations - invalidating the "all docs shared" assumption (which meant *shared among employees*, not the world) and that exposure is not reversible once content is cached/indexed externally. An IP allowlist keeps the corpus internal without any per-user login.

**Accepted MVP risk (explicit):** IP allowlisting is a network gate, **not authentication**. For MVP we accept the residual risks: no per-user audit trail, no per-user revocation, no per-user throttling or abuse attribution, and no ability to pass a real user identity into `userContext` for document-level ACL filtering. This is acceptable only while the indexed corpus is confirmed to be broadly employee-readable. If restricted spaces/repos enter scope, add identity and permission-aware retrieval before indexing them.

**Why not SSO in MVP:** with per-team cost removed and restricted-document ACLs out of scope for MVP, SSO is deferred to keep the first slice small. This is a conscious risk acceptance, not a claim that identity has no security value.

**Secondary benefit:** keeps internet bots/scrapers off the org-wide agentic query-count cap (day-one default 10 per UTC day; the historical ~2,000/day sizing is superseded in ADR-0007), so abuse can't deny service to colleagues.

**Required MVP control - request logging (confirmed 2026-06-21):** every `/query` request is logged with **source IP + timestamp + the query text** (and the routed Tier + outcome). This is cheap audit without identity: it gives "what happened" visibility for incident response and lets abuse be attributed to a source IP/CIDR (coarse, but the only allowlisted clients are office/VPN ranges). It does **not** replace per-user audit - it is the accepted MVP substitute.

**Consequences:**
- The `/query` tracer bullet uses **API Gateway REST API + resource-policy IP allowlist**, and **logs every request (IP + timestamp + query)**; no IdP/SSO work in MVP.
- HTTP API is deferred unless/until a later auth design makes it preferable.
- **SSO is deferred, not cancelled** - add it later if per-user rate-limiting, audit-by-user, restricted-document ACL, or stronger revocation is needed (the KB's `userContext` is ready for that).
