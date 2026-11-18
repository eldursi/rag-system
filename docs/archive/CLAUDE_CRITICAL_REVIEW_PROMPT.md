> **Archived 2026-11-18.** Historical record; it describes the system as it was on its date. Current facts: AGENTS.md, docs/decision-log.md, docs/system/.

# Claude critical review prompt

Use this prompt after 02:30 BST when asking Claude to review the current Codex changes.
Claude must review only; it must not modify files.

```text
You are a skeptical principal engineer and security reviewer. Review the current rag-system
repo changes critically and adversarially. Do not modify files.

Goal of the system:
Internal, org-wide, high-accuracy RAG over employee-readable internal docs on AWS eu-west-1,
built on Amazon Bedrock Managed Knowledge Base + verified agentic retrieval, with a
ports/adapters application layer. MVP access is API Gateway REST API + resource-policy IP
allowlist; no SSO; no restricted documents indexed.

Read these files:
- docs/03_build_plan.md
- docs/08_tickets.md
- docs/HANDOFF.md
- docs/STEP0_CONSOLE_GATE.md
- docs/00_README.md
- docs/01_architecture.md
- CLAUDE.md
- AGENTS.md
- spikes/bakeoff/README.md
- spikes/bakeoff/SCORING.md
- spikes/bakeoff/questions.example.json
- Relevant code under src/, tests/, infra/, and spikes/bakeoff/bakeoff.py

Review focus:
1. Does docs/03_build_plan.md accurately distinguish completed AWS-free skeleton work from
   AWS-touching work still blocked by Step 0/1?
2. Are Ticket #1, #2, and #3 statuses in docs/08_tickets.md honest and not over-claimed?
3. Do the new bake-off artifacts actually help Step 1 without pretending real corpus/evidence
   exists?
4. Are AWS claims fact-checked or clearly marked [VERIFY], especially AgenticRetrieveStream,
   Managed KB/Confluence availability, pricing, and CloudFormation support?
5. Do the code and docs still match the architecture: no AWS in core/modules, ports/adapters,
   exact tier = ExactLookup + Retrieve, audit logging, AnswerPolicy grounding/refusal,
   bounded maxAgentIteration?
6. What is the most important thing to fix before any AWS-touching work starts?

Output:
- Findings first, severity-ranked.
- File/section references.
- Concrete fixes.
- If there are no blocking issues, say so and identify residual risks.
```

Suggested command:

```bash
claude --print --effort high "$(cat docs/CLAUDE_CRITICAL_REVIEW_PROMPT.md)"
```
