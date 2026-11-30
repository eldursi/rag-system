---
title: Meridian Engineering Handbook
date: 2024-07-10
---

# Meridian Engineering Handbook

A fictional internal knowledge base used as a **sample corpus** for the RAG system: realistic,
employee-readable docs (the kind GitLab/Confluence would hold) for ingestion tests, the Evaluation set,
and seeding a Knowledge Base data source in dev. The bake-off is closed. All content here is invented.

## How this maps to the system
- Files use the GitLab-ingestion **front-matter contract**: a leading `---` fence with `title:` and
  optional `identifiers:` (a comma list of `kind:value`, kinds = `jira-key | feature-flag | route |
  service-repo`). The ingestion path extracts these into the exact-lookup index. Each file also
  declares a `date:`; `scripts/gen_seed_metadata.py` runs the files through the real exporter, which
  writes it as `modified_at` in the `.metadata.json` metadata file.
- Each identifier is declared by **exactly one** doc (a doc claiming an identifier another doc also
  claims is dropped as ambiguous - by design), so they all index cleanly.

## Contents
- `runbooks/` - operational procedures (deploy/rollback, incident response).
- `services/` - the service catalogue (checkout, auth, ledger).
- `architecture/` - how the pieces fit together.
- `security/` - data classification and handling.
- `engineering/` - onboarding and the feature-flag register.
