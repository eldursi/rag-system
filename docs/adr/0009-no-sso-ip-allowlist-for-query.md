# No SSO for MVP; `/query` gated by REST API IP allowlist

> **Superseded by [ADR-0019](0019-public-unauthenticated-query-api-no-ip-allowlist.md) (2026-11-18).** The IP allowlist is removed. This page stays as history.

The original docs put **company SSO** (single sign-on, one company login) in front of `/query`. Its stated job was *"caller identity for cost/rate-limiting"*. In other words, it supported cost attribution for each team. **ADR-0005 removed cost for each team** (an org-wide cap only). **ADR-0010 requires the indexed corpus to be readable by employees.** So the MVP needs **no ACL for single documents** (ACL: access-control list, the rules about who may read what). Both reasons that the original docs gave for SSO are therefore gone for the MVP.

**Decision:** the MVP has **no authentication of single users** on `/query`. Access is gated by an **IP allowlist** at the edge. The list holds the CIDR ranges (blocks of IP addresses) of the office and the VPN. There is no integration with an identity provider and no user management.

**Mechanism (corrected):** we use an API Gateway **REST API** with an API Gateway **resource policy**. The policy allows only the CIDR ranges of the office and the VPN. For example, it can use an explicit deny with `NotIpAddress` on `aws:SourceIp`. It must include IPv6 ranges if clients can use IPv6. We do **not** use the earlier design of an `HTTP API + WAF IP-set`. HTTP APIs do not support resource policies. AWS WAF (the AWS web application firewall) works with API Gateway REST APIs, not with HTTP APIs. The MVP IP gate does not need WAF.

**Why not public:** the system answers from the **internal** corpus (GitLab, Confluence, Jira). That includes runbooks and security and compliance documents. A public endpoint with no authentication would let anyone on the internet extract internal company information, complete with grounded citations. That breaks the assumption "all docs shared", which meant *shared among employees*, not with the world. We also cannot undo this exposure once content is cached or indexed outside the company. An IP allowlist keeps the corpus internal without a login for each user.

**Accepted MVP risk (explicit):** an IP allowlist is a network gate. It is **not authentication**. For the MVP we accept the risks that remain:

- there is no audit trail for each user;
- we cannot revoke access for one user;
- we cannot throttle one user or trace abuse to one user;
- we cannot pass a real user identity into `userContext` to filter documents by ACL.

This is acceptable only while we confirm that employees can broadly read the indexed corpus. If restricted spaces or repos come into scope, we must add identity and permission-aware retrieval before we index them.

**Why not SSO in the MVP:** the MVP has no cost tracking for each team, and ACLs for restricted documents are out of scope. So we defer SSO to keep the first slice small. We accept the risk on purpose. We do not claim that identity has no security value.

**Secondary benefit:** the allowlist keeps internet bots and scrapers away from the org-wide cap on agentic queries. The day-one default is 10 per UTC day. The historical sizing of about 2,000 a day is superseded in ADR-0007. So abuse cannot deny service to colleagues.

**Required MVP control - request logging (confirmed 2026-06-21):** we log every `/query` request with the **source IP, a timestamp and the query text**. We also log the routed Tier and the outcome. This is a cheap audit without identity. It shows what happened during an incident. It lets us trace abuse to a source IP or CIDR. That is coarse, but the only clients on the allowlist are on the office or VPN ranges. It does **not** replace an audit for each user. It is the MVP substitute that we accept.

**Consequences:**
- The `/query` tracer bullet (the first thin working version, end to end) uses an **API Gateway REST API with an IP allowlist in a resource policy**. It **logs every request (IP + timestamp + query)**. The MVP has no IdP or SSO work.
- We defer the HTTP API, unless a later authentication design makes it the better choice.
- **SSO is deferred, not cancelled.** We add it later if we need rate limits for each user, an audit for each user, ACLs for restricted documents, or stronger revocation. The `userContext` of the Knowledge Base (KB) is ready for that.
