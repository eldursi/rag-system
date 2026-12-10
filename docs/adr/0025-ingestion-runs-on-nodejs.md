# ADR-0025 - Ingestion runs on Node.js

- **Status:** accepted
- **Date:** 2026-12-03
- **Decision:** The 6 ingestion Lambdas run on Node.js 24 and are written in TypeScript.
- **Decided by:** owner

## Context

Ingestion is the part of the system that copies GitLab and Confluence pages into the corpus and asks the
Knowledge Base to index them. It runs as 6 Lambdas: the GitLab importer, the Confluence importer, the
cleanup of removed projects or spaces, the acceptance Lambda, the finalisation Lambda and the index queue
consumer.

Node.js and TypeScript are Dunelm's main programming language and runtime. The query Lambda and every
other Lambda in the system already use them. Ingestion needs nothing that only another language
provides: it calls the GitLab and Confluence REST APIs and a small set of AWS services.

A second language for ingestion would add a second toolchain, a second test runner and a second
layering rule. The query Lambda and ingestion also share contracts, such as the shape of an index
request. With 2 languages, each contract exists twice and 2 test suites must keep the copies in step.

## Decision

The 6 ingestion Lambdas run on Node.js 24, are written in TypeScript, and are bundled with
`NodejsFunction` like every other Lambda. The reason is consistency with Dunelm's main language and
with the rest of the system.

The code lives in `ingestion/`, in 4 folders:

- `ingestion/core/`: code with no AWS SDK import: the engine, metadata files and source content
- `ingestion/sources/`: the GitLab and Confluence REST clients and adapters
- `ingestion/aws/`: the S3, DynamoDB, Step Functions, Bedrock, CloudWatch and Secrets Manager adapters
- `ingestion/handlers/`: 1 entry file per Lambda. These are the only files that read `process.env`.

We considered Python. We did not choose it because it is not Dunelm's main language, and it adds a
second toolchain and a second copy of every shared contract.

We considered putting the code under `src/`. We did not choose it because `src/` is the query Lambda,
with its own rule for environment variables and 1 wiring file.

## Consequences

- **1 toolchain for all production code:** 1 language, 1 test runner and 1 layering rule. The query
  Lambda and ingestion share contract types directly.
- **No Python in ingestion.** A test fails on any `.py` file under `ingestion/`.
- **5 AWS SDK dependencies, approved by the owner:** `@aws-sdk/client-s3`, `client-sfn`,
  `client-bedrock-agent`, `client-cloudwatch` and `client-secrets-manager`.
- **Source API calls refuse redirects.** The HTTP client sets `redirect: 'error'`, so no access token
  follows a redirect to another host.
- **Python stays in the repository** for `eval/` and the docs builder, `zensical`. No production code is
  Python.
- We revisit this decision if Dunelm changes its main language, or if ingestion needs a library that
  exists only for another language.
