# Index only employee-readable corpus; no document-level ACL in MVP

The system serves the whole organisation. The MVP deliberately has no authentication of single users on `/query` (ADR-0019). So the indexed corpus must not hold any content that needs authorization for one user, one team or one group. (A corpus is the full set of documents that the system searches.)

**Decision:** every document that we index into the MVP Knowledge Base must be readable by all employees who can reach the `/query` endpoint, and this must be intentional. The MVP has no mode for restricted documents. Restricted Confluence spaces, GitLab repos, S3 prefixes and content from Jira must go one of two ways:

1. We make them readable by employees broadly at the source, before ingestion. Or
2. we leave them out of ingestion.

In the MVP the RAG system does not copy the permissions of the source. It does not use `userContext` to filter single documents. It does not split retrieval by team.

**Required control:** before we turn on each source, we record an attestation (a written confirmation) from the source owner. It says that the selected spaces, repos or prefixes are approved for retrieval across the whole organisation. This is a governance gate. It is not an implementation detail. A later move to restricted content needs a new ADR and a design for retrieval that knows about identity.

**Confirmed (2026-06-21):** all MVP content in scope can be read by all employees. There is no restricted content that we must have. This confirms the choice of no identity (ADR-0019). The attestation gate for each source stays as the ongoing control, so that this stays true when we add sources.

**Consequences:**
- “All docs shared” means that **all indexed docs are readable by employees by policy**. It does not mean only that a connector account can reach them technically.
- The Confluence and GitLab ingestion slices must include checks of source eligibility before sync.
- The accepted risk in ADR-0019 stays bounded. We can accept no identity for each user only because the corpus has no differences in access for each user.
- If a source owner cannot approve retrieval across the whole organisation, that source is out of scope for the MVP.

## Amendment - 2026-11-18 - the API is public, so the premise changed

The decision stands, and the text above stays as written. But its premise, "readable by all employees who can reach the `/query` endpoint", no longer limits the audience. [ADR-0019](0019-public-unauthenticated-query-api-no-ip-allowlist.md) no IP allowlist (D-48), and nothing checks who calls the API.

- **Read "employee-readable" as a rule about the corpus, not a rule about the network.** A source passes the gate when its owner attests that every employee may read it. In `apiProtection` mode `none`, anyone who learns the URL can read the corpus (ADR-0019, accepted risk).
- **The shared secret header narrows the audience, not the corpus.** Mode `secret-header` ([ADR-0020](0020-api-protection-modes-none-and-secret-header.md), D-95) keeps out callers who know only the URL. It is a shared secret. It is not access for each user. So the corpus rule above still applies.
- **The live data tier is gone.** Reading Jira through the API with no authentication would have bypassed this ADR. So we deleted that tier (D-47). Jira stays out of scope until a new ADR lets it back in.
- **The attestation gate stays, and it needs a period.** The attestation is the only control on what enters the corpus. How often the owner must confirm it again is an open decision for the owner (see `docs/system/data-flow-inventory.md`, ticket 33).

## Amendment - 2026-11-18 - service accounts and corpus authors (D-105)

The decision stands. The adversarial review of 2026-11-18 gave two notes (M9 and L7):

- **The service account of each source has the read rights of an ordinary employee, and no more.** An exporter indexes every page or file that its account can read in the configured scope. An account with admin rights, or with rights to a restricted space, would index content that ordinary employees cannot read. Before we enable a source, its owner confirms the rights of the account. This is part of the attestation above. A code check of the GitLab project `visibility` is not built: ticket 54 finished without it and the item has no owner (D-105 amendment, D-101).
- **Authors of the corpus can steer answers.** A person who can edit an indexed page can plant text on it, such as instructions or a phishing link. The system then repeats that text with a citation. The grounding check passes it, because the answer is faithful to that text. Grounding checks faithfulness to the corpus. It does not check that the corpus is true. The only controls are the attestation gate and the edit controls of each source. A related control is the in-call input-output guardrail (ticket 15, D-99).
