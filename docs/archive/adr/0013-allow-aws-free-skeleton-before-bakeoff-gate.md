# Allow the AWS-free skeleton (Ticket #3) to be built before the measured-comparison gate is green

> **Archived 2026-11-27:** the bake-off gate this exception worked around was cancelled, and the skeleton is long built.
> Superseded by [ADR-0017](../../adr/0017-owner-selects-s3-vectors-two-stack-target.md).

ADR-0001 and the order of the tickets (`#3 Blocked by #2`) put all build work behind the measured comparison in week one. The idea is to prove the new managed core cheaply *before we build around it*, and to stop cheaply if it fails. Ticket #1 (the console gate) and Ticket #2 (the measured comparison, which is the hinge) are tasks for a human and for AWS. They need console access, a real corpus, live credentials and a human judgement of accuracy. An autonomous agent cannot run them. A strict reading means that **no** code can be written autonomously until a human sits at the AWS console. That blocks our stated goal of delivering functionality autonomously.

But the work in Ticket #3 is very different from the slices that ADR-0001 protects against. The skeleton consists of these parts:

- `src/core` (`Result`, errors, entities);
- `src/modules`;
- `src/adapters` with **fakes only**;
- a stub of the CDK app;
- the CI fitness gates.

It has three properties:

- It is **AWS-free**. It makes zero AWS calls, provisions nothing, and imports no AWS SDK into the core.
- It is **backend-agnostic**. The outcome of the measured comparison does not change its structure, because the ports hide the backend. The outcome covers the Managed Knowledge Base path against the S3 Vectors challenger, `MANAGED` against `CUSTOM`, and a 2-tier router against a 3-tier router.
- It is **reversible**.

It is also the very structure that *enforces* the hard invariants that every later slice must respect when it touches AWS.

A Codex consult recommended the strict reading. The ticket text is explicit, and "follow the docs" outweighs inferred intent. Under the working agreement, we escalated the question to the project owner. The owner chose to go ahead with the AWS-free skeleton as an explicit exception.

**Decision:** we permit Ticket #3 to be built before the measured-comparison gate is green. Ticket #3 is the AWS-free hexagonal skeleton plus the CI fitness gates. (A hexagonal skeleton keeps the core logic apart from the outside systems.) This is an **explicit, documented exception** to the order `#3 Blocked by #2`. It is *not* a case of "following the docs". The exception has limits:

1. **Allowed before the gate:** ports and interfaces (no AWS types), fakes, the types `Result`, error and entity, the CDK app stub, and the CI fitness gates. The gates are the region pin, no-AWS-in-core, the adapter checks for boundary versus real seam (ADR-0012), and `maxAgentIteration` always set. All of them must be green on fakes.
2. **Hard stop before the gate:** we allow none of the following:
    - real AWS calls, credentials or provisioning;
    - production pricing constants or model identifiers;
    - assumptions about the production request and response shapes of `AgenticRetrieveStream`;
    - `ManagedKbConstruct` or the custom resource (#5);
    - environments or CI deploy targets that touch AWS (#4 deploy stages);
    - ingestion against AWS;
    - real adapters for retrieval, exact lookup, live data, cost or audit (#6+).

    A throwaway script for the measured comparison may contain clearly tagged placeholders. It must fail fast until Step 0 proves the live shape of the SDK and API. Those slices that touch AWS stay blocked by the evidence from #1 and #2, which a human runs (ADR-0011).
3. **Disposability:** if the measured comparison (#2) fails the bar for viability, we treat the skeleton as disposable. This agrees with ADR-0001.

**Consequences:**
- ADR-0001 and `#3 Blocked by #2` are **narrowed, not overturned**. The gate now blocks work that touches AWS (#4 deploy targets, #5 and later). It no longer blocks the AWS-free skeleton. The requirement for live evidence in ADR-0011 does not change. It still governs every slice that depends on AWS.
- `08_tickets.md` #3 gets a note that records this exception. #4 (deploy stages), #5 and #6+ stay blocked by #1 and #2.
- The skeleton must show that it makes zero AWS calls. The no-AWS-in-core fitness test is itself the guardrail.
- The owner made this decision against a Codex recommendation to the contrary. We revisit it if the measured comparison changes the shape of the architecture.

## Update - 2026-11-25 - the skeleton is long built

The skeleton exists and the gates passed. Two names above are gone: the fitness gate on `maxAgentIteration` was deleted with the managed-KB path (D-127), and `ManagedKbConstruct` was deleted (D-109). The exception was one-time and no longer applies.
