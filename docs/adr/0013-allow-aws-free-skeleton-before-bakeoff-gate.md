# Allow the AWS-free skeleton (Ticket #3) to be built before the measured-comparison gate is green

ADR-0001 and the ticket ordering (`#3 Blocked by #2`) sequence all build work behind the week-one measured comparison: prove the days-old managed core cheaply *before scaffolding around it*, and abort cheaply if it fails. Ticket #1 (console gate) and Ticket #2 (the measured comparison — the hinge) are human + AWS tasks (console access, a real corpus, live credentials, human accuracy judgement). An autonomous agent cannot run them. Taken literally, that strict reading means **no** code can be written autonomously until a human is at the AWS console — blocking the stated goal of delivering functionality autonomously.

The work in Ticket #3 is, however, qualitatively different from the slices ADR-0001 is protecting against. The skeleton — `src/core` (`Result`, errors, entities), `src/modules`, `src/adapters` with **fakes only**, a CDK app stub, and the CI fitness gates — is **AWS-free** (makes zero AWS calls, provisions nothing, imports no AWS SDK into core), **backend-agnostic** (the measured-comparison outcome — Managed Knowledge Base path vs S3 Vectors challenger, `MANAGED` vs `CUSTOM`, 2-tier vs 3-tier router — does not change the skeleton's structure because the ports hide the backend), and **reversible**. It is also the very structure that *enforces* the hard invariants every later AWS-touching slice must respect.

A Codex consult recommended the strict reading (the ticket text is explicit; "follow the docs" outweighs inferred intent). The split was escalated to the project owner per the working agreement, who chose to proceed with the AWS-free skeleton as an explicit exception.

**Decision:** permit Ticket #3 (the AWS-free hexagonal skeleton + CI fitness gates) to be built before the measured-comparison gate is green, as an **explicit, documented exception** to the `#3 Blocked by #2` ordering — *not* as "following the docs". The exception is bounded:

1. **Allowed pre-gate:** ports/interfaces (no AWS types), fakes, `Result`/error/entity types, the CDK app stub, and the CI fitness gates (region pin, no-AWS-in-core, boundary-vs-real-seam adapter checks per ADR-0012, `maxAgentIteration`-always-set). All green on fakes.
2. **Hard stop before the gate:** no real AWS calls, credentials, provisioning, production pricing constants, model identifiers, or production `AgenticRetrieveStream` request/response-shape assumptions; no `ManagedKbConstruct`/custom resource (#5), no environments/CI deploy targets that touch AWS (#4 deploy stages), no ingestion against AWS, no real retrieval/exact/live/cost/audit adapters (#6+). A throwaway measured-comparison script may contain clearly tagged placeholders only if it fails fast until Step 0 proves the live SDK/API shape. Those AWS-touching slices remain blocked by the human-run #1/#2 evidence (ADR-0011).
3. **Disposability:** if the measured comparison (#2) fails the viability bar, the skeleton is treated as disposable, consistent with ADR-0001.

**Consequences:**
- ADR-0001 and `#3 Blocked by #2` are **narrowed, not overturned**: the gate now blocks AWS-touching work (#4 deploy targets, #5+), not the AWS-free skeleton. ADR-0011's live-evidence requirement is unchanged and still governs every AWS-dependent slice.
- `08_tickets.md` #3 gains a note recording this exception; #4 (deploy stages), #5, #6+ stay blocked by #1/#2.
- The skeleton must demonstrably make zero AWS calls — the no-AWS-in-core fitness test is itself the guardrail.
- This decision was made by the owner over a dissenting Codex recommendation; revisit if the measured comparison changes the architecture's shape.
