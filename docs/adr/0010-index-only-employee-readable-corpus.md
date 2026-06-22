# Index only employee-readable corpus; no document-level ACL in MVP

The system is org-wide and the MVP deliberately has no per-user authentication on `/query` (ADR-0009). Therefore the indexed corpus must not contain content that requires per-user, per-team, or group-based authorization.

**Decision:** every document indexed into the MVP Knowledge Base must be intentionally readable by all employees who can reach the `/query` endpoint. There is no restricted-document mode in MVP. Restricted Confluence spaces, GitLab repos, S3 prefixes, or Jira-derived content are either:

1. made broadly employee-readable upstream before ingestion, or
2. excluded from ingestion.

The RAG system does not mirror source permissions, does not use `userContext` for document-level filtering, and does not split retrieval by team in MVP.

**Required control:** before enabling each source, record a source-owner attestation that the selected spaces/repos/prefixes are approved for org-wide retrieval. This is a governance gate, not an implementation detail. A later move to restricted content requires a new ADR and an identity-aware retrieval design.

**Confirmed (2026-06-21):** all in-scope MVP content is all-employee-readable — there is no must-have restricted content. This validates the no-identity posture (ADR-0009). The per-source attestation gate below remains the ongoing control so this stays true as sources are added.

**Consequences:**
- “All docs shared” means **all indexed docs are employee-readable by policy**, not merely technically accessible to a connector account.
- The Confluence and GitLab ingestion slices must include source eligibility checks before sync.
- The accepted risk in ADR-0009 remains bounded: no per-user identity is acceptable only because the corpus itself has no per-user access distinctions.
- If a source owner cannot approve org-wide retrieval, that source is out of MVP scope.
