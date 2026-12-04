# ADR-0025 - Ingestion runs on Node.js

- **Status:** accepted 2026-12-03 (owner decision); not built yet. Spec and tickets:
  `.scratch/ingestion-typescript/`.
- **Decision:** [D-274](../decision-log.md#d-274). Amends ADR-0012 (ingestion is Python) and ADR-0014
  (`boto3` as a standard tool).
- **State design:** [ADR-0026](0026-ingestion-state-one-file-per-scope.md) replaces the checkpoint claim named below.

## Rule today

The 6 ingestion Lambdas run on Node.js 24, written in TypeScript, bundled with `NodejsFunction` like
every other Lambda: the GitLab and Confluence importers, cleanup of removed projects or spaces, the
acceptance Lambda, the finalisation Lambda and the index queue consumer.

The code stays in `ingestion/`, in 4 folders:

- `ingestion/core/`: pure code with no AWS SDK import: the engine, metadata files, source content;
- `ingestion/sources/`: the GitLab and Confluence REST clients and adapters;
- `ingestion/aws/`: the S3, DynamoDB, Step Functions, Bedrock, CloudWatch and Secrets Manager adapters;
- `ingestion/handlers/`: 1 entry file per Lambda, the only readers of `process.env`.

The behaviour does not change: change-only import, the write gate, removal markers, held-back
documents and the source lock keep their rules. The checkpoint claim does not carry over: ADR-0026 replaces it with
1 state file per project or space.

Until the switch (tickets 07 and 08 of the spec), the Python in `ingestion/` is still what runs.

## Why

- 1 language for all production code: 1 toolchain, 1 test runner, 1 layering rule, shared
  contract types instead of JSON files kept in step by 2 test suites.
- Nothing ties ingestion to Python: it uses only the standard library and `boto3`.

## Consequences

- **Greenfield switch.** The new code does not copy Python's byte formats. At the switch, the
  corpus prefixes `gitlab/` and `confluence/`, the sync state `ingestion-state/` and the `lock#` and
  `source#` items are emptied, and the first run imports and embeds everything once.
- **Rule 9 exception.** The architecture tests that pin the Python runtime, handler strings or
  `.py` files change in the tickets that port each part.
- **Deliberate behaviour changes.** Source API calls refuse redirects (`redirect: 'error'`), so no
  token follows a redirect. Ops emails show named TypeScript errors in place of Python built-in
  names such as `KeyError`.
- **Dependencies (owner-approved).** `@aws-sdk/client-s3`, `client-sfn`, `client-bedrock-agent`,
  `client-cloudwatch`, `client-secrets-manager`.
- **Python stays in the repo** for `eval/` and the docs builder (`zensical`). No production code is
  Python.

## Considered options

- **Keep Python.** It works and is well tested, but it keeps 2 toolchains and 2 copies of every
  contract for production code. Rejected by the owner.
- **Port with byte-identical output.** It avoids 1 full re-embed but needs Python-compatible JSON,
  URL and whitespace helpers forever. Rejected: the project is greenfield.
- **Put the code under `src/`.** `src/` is the query Lambda, with its own env rule and 1 wiring file.
  Rejected.
