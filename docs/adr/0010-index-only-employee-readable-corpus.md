# Index only employee-readable corpus; no document-level ACL in MVP

The system is org-wide and the MVP deliberately has no per-user authentication on `/query` (ADR-0009). Therefore the indexed corpus must not contain content that requires per-user, per-team, or group-based authorization.

**Decision:** every document indexed into the MVP Knowledge Base must be intentionally readable by all employees who can reach the `/query` endpoint. There is no restricted-document mode in MVP. Restricted Confluence spaces, GitLab repos, S3 prefixes, or Jira-derived content are either:

1. made broadly employee-readable upstream before ingestion, or
2. excluded from ingestion.

The RAG system does not mirror source permissions, does not use `userContext` for document-level filtering, and does not split retrieval by team in MVP.

**Required control:** before enabling each source, record a source-owner attestation that the selected spaces/repos/prefixes are approved for org-wide retrieval. This is a governance gate, not an implementation detail. A later move to restricted content requires a new ADR and an identity-aware retrieval design.

**Confirmed (2026-06-21):** all in-scope MVP content is all-employee-readable - there is no must-have restricted content. This validates the no-identity posture (ADR-0009). The per-source attestation gate below remains the ongoing control so this stays true as sources are added.

**Consequences:**
- “All docs shared” means **all indexed docs are employee-readable by policy**, not merely technically accessible to a connector account.
- The Confluence and GitLab ingestion slices must include source eligibility checks before sync.
- The accepted risk in ADR-0009 remains bounded: no per-user identity is acceptable only because the corpus itself has no per-user access distinctions.
- If a source owner cannot approve org-wide retrieval, that source is out of MVP scope.

## Amendment - 2026-11-18 - the API is public, so the premise changed

The decision stands and the text above stays as written. Its premise, "employee-readable by all
employees who can reach the `/query` endpoint", no longer limits the audience. ADR-0009 is
superseded by [ADR-0019](0019-public-unauthenticated-query-api-no-ip-allowlist.md) (D-48), and nothing
checks who calls the API.

- **Read "employee-readable" as a corpus rule, not a network rule.** A source passes the gate when its
  owner attests that every employee may read it. In `apiProtection` mode `none` the corpus is
  effectively readable by anyone who learns the URL (ADR-0019, accepted risk).
- **The shared secret header narrows the audience, not the corpus.** Mode `secret-header`
  ([ADR-0020](0020-api-protection-modes-none-and-secret-header.md), D-95) keeps out callers who know
  only the URL. It is a shared secret, not per-user access, so the corpus rule above still applies.
- **The live data tier is gone.** Reading Jira through the unauthenticated API would have bypassed this
  ADR, so the tier was deleted (D-47). Jira stays out of scope until a new ADR re-admits it.
- **The attestation gate stays and needs a period.** The attestation is the only control on what
  enters the corpus. Its recertification period is an open owner decision (see
  `docs/system/data-flow-inventory.md`, ticket 33).

## Amendment - 2026-11-18 - service accounts and corpus authors (D-105)

The decision stands. Two notes from the adversarial review of 2026-11-18 (M9 and L7):

- **Each source's service account has an ordinary employee's read rights, no more.** An exporter
  indexes every page or file its account can read in the configured scope. An account with admin or
  restricted-space rights would index content that ordinary employees cannot read. Before a source
  is enabled, its owner confirms the account's rights as part of the attestation above. The code
  check of GitLab project `visibility` is open work (review M9, ticket 54).
- **Corpus authors can steer answers.** A person who can edit an indexed page can plant text, such as
  instructions or a phishing link, that the system then repeats with a citation. The grounding check
  passes it, because the answer is faithful to that text. Grounding checks faithfulness to the
  corpus, not the truth of the corpus. The attestation gate and each source's own edit controls are
  the only controls. Related: the in-call input-output guardrail (ticket 15, D-99).
