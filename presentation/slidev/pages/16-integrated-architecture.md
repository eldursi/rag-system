---
layout: default
---

<div class="sec">16 · Integrated AWS architecture</div>

# Integrated AWS Application Architecture

<p class="sub">Document preparation, answering, feedback and evaluation share the application and its operational controls.</p>

<IntegratedSystem />

<!--
This view brings the application journeys together. The upper path prepares approved documents and writes the vector index. Backstage calls the query API; the query Lambda reads the index, uses state and calls Bedrock. Feedback reaches the notifier asynchronously through the feedback table stream.

Evaluation calls the same API from a CLI or an optional scheduled runner. CloudWatch records audit and operational evidence. Alarms and budget controls support operators and enforce the configured spend stop. The MCP company gateway is a proposed integration; Cursor remains untested.

This is a subsystem overview. The earlier views show the distinct state tables, workflow branches, trust boundaries and failure paths. Production validation remains outstanding. The demonstration follows one question through the development API.

**Reference (not spoken):**
- Sources: docs/system/system-map.md; infra/ingestion-stack.ts; infra/retrieval-stack.ts; infra/constructs/feedback-notify-construct.ts; infra/constructs/evaluation-schedule-construct.ts; src/compose.ts; docs/connect-ai-coding-tool.md.
-->
