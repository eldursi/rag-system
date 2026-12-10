# ADR-0010 - Index only content that every employee may read; no document-level access control

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** The corpus holds only GitLab projects and Confluence spaces that every employee can read and that are configured for import, and the system has no document-level access control.
- **Decided by:** owner

## Context

The system answers questions from a corpus of GitLab Markdown and Confluence pages. Everyone with access to Backstage, the portal that hosts the chat, can read what is indexed.

Source systems restrict content. A Confluence space, a GitLab project or an S3 prefix can be readable by a single team. If such content enters the corpus, any employee can read it through an answer, because retrieval does not know who asks.

Building access control per document needs identity-aware retrieval: copying source permissions, filtering documents by user and splitting retrieval by team. The system does not have these.

An exporter indexes every page its service account can read in the configured scope. The account therefore decides what enters the corpus.

## Decision

Every indexed document must be readable by all employees, on purpose. A restricted Confluence space, GitLab project or S3 prefix goes 1 of 2 ways:

1. its owner makes it readable by all employees at the source, before ingestion; or
2. we leave it out of ingestion.

The corpus holds the employee-readable GitLab projects (`gitlabProjects`) and Confluence spaces (`confluenceSpaces`) that are configured for import. No written approval per project or space is needed.

The service account of each source has the read rights of an ordinary employee, and no more. This rule is the only control on what enters the corpus. The source owner confirms it in writing before we enable the source. How often an owner must confirm it again is an open owner decision (`docs/system/data-flow-inventory.md`, ticket 33).

The system does not copy source permissions, does not filter documents by user (`userContext`) and does not split retrieval by team. Jira is out of scope.

This rule is about the corpus, not the network. In `apiProtection` mode `none`, anyone who learns the URL can read the corpus (ADR-0019). Mode `secret-header` (ADR-0020) keeps out callers who know only the URL. It is a shared secret, not access per user, so the corpus rule applies in both modes.

Corpus authors can steer answers. A person who can edit an indexed page can plant text on it, such as instructions or a phishing link. The system repeats it with a citation, and the grounding check passes it, because grounding checks faithfulness to the corpus, not truth. The controls are the service-account rule, the edit controls of each source and the input-output guardrail (ADR-0008).

We considered a code check of GitLab project `visibility`. We did not build it (D-105).

## Consequences

- A move to restricted content needs a new ADR and identity-aware retrieval.
- Anyone who can edit an indexed page can influence answers, and the system cannot detect it.
- Correctness of the corpus depends on the service-account rights, which no code checks.
- We revisit this decision if the owner wants restricted content in the corpus.
