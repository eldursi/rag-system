# ADR-0010 - Index only content that every employee may read; no document-level access control

- **Status:** accepted. Rewritten 2026-11-27 to state the current rule.
- **Amended 2026-12-03 ([D-269](../decision-log.md#d-269)):** no written approval per project or space. The corpus
  holds employee-readable GitLab projects and Confluence spaces that are configured for import. Everyone with access
  to Backstage can read what is indexed. Of the attestation gate below, only the service-account rule stays. The first
  gate item and the consequence about a source owner who cannot approve no longer apply.

## Rule today

**The corpus rule.** Every indexed document must be readable by all employees, on purpose. A restricted Confluence
space, GitLab project or S3 prefix goes 1 of 2 ways:

1. its owner makes it readable by all employees at the source, before ingestion; or
2. we leave it out of ingestion.

The system does not copy source permissions, does not filter documents by user (`userContext`) and does not split
retrieval by team. Jira is out of scope.

**The attestation gate.** Before we enable a source, its owner confirms in writing:

- the selected spaces, projects or prefixes are approved for retrieval by the whole organisation;
- the source's service account has the read rights of an ordinary employee, and no more. An exporter indexes
  every page its account can read in the configured scope.

This gate is the only control on what enters the corpus. How often an owner must confirm it again is an open owner
decision (`docs/system/data-flow-inventory.md`, ticket 33).

**A rule about the corpus, not the network.** In `apiProtection` mode `none`, anyone who learns the URL can read
the corpus (ADR-0019). Mode `secret-header` (ADR-0020) keeps out callers who know only the URL. It is a shared
secret, not access per user, so the corpus rule still applies in both modes.

**Corpus authors can steer answers.** A person who can edit an indexed page can plant text on it, such as
instructions or a phishing link. The system repeats it with a citation, and the grounding check passes it.
Grounding checks faithfulness to the corpus, not truth. The controls are the attestation gate, the edit controls of
each source and the input-output guardrail (ADR-0008).

## Consequences

- A move to restricted content needs a new ADR and identity-aware retrieval.
- If a source owner cannot approve org-wide retrieval, that source is out of scope.
- A code check of GitLab project `visibility` is not built (D-105).

## History

- 2026-06-21: the owner confirmed that all in-scope content is readable by all employees.
- 2026-11-18: the API became public (ADR-0019, D-48); "employee-readable" became a corpus rule. The Jira live tier
  was deleted (D-47). The secret-header mode was added (ADR-0020, D-95).
- 2026-11-18: service-account rights and corpus authors were added to the gate (D-105).
- 2026-12-03: the owner removed the written approval per project or space; configuration for import is the rule (D-269).
