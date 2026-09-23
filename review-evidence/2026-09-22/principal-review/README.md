# Independent principal-review inputs

Reviewed baseline: `73a4189`, 22 September 2026. These are independent reviewer reports, not accepted implementation decisions. The working plan in `rag-system/docs/plans/final-improvements-plan.md` reconciles their findings.

- `defect-revalidation.md`: GPT-5.6 Luna, high reasoning; offline reproductions and targeted tests.
- `architecture-challenge.md`: GPT-5.6 Sol, high reasoning; boundaries, minimum changes and release sequencing.

The reviewers disagree about retry semantics. Neither durable replay nor conservative per-attempt counting has been selected by the owner. In particular, do not adopt a free retry after a failed model call without accounting for possibly completed paid work. The plan explicitly addresses this limitation. Test selections overlap; counts cannot be added. No live AWS verification was performed.
