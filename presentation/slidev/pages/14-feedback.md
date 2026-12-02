---
layout: default
clicks: 5
---

<div class="sec a">14 · Feedback</div>

# Feedback Processing Architecture

<p class="sub">A thumbs-down creates or updates feedback. Eligible reports can appear in a batched email.</p>

<FeedbackFlow :step="$clicks" />

<!--
Feedback does not change the index, the model or retrieval. A thumbs-down calls `POST /feedback`, which creates or updates a feedback item.

[click] The feedback table stream starts the notifier for thumbs-down reports.
[click] The notifier batches up to 25 changes and can wait 5 minutes. A repeated thumbs-down does not create a new notification.
[click] The notification cap permits 25 emails per UTC day. The system records feedback even when it cannot send another email.
[click] One eligible batch sends a digest to OpsAlerts. The digest contains trace IDs, categories and comments, never question text or source IP.
[click] A failed batch reaches a 14-day failure queue and raises an alarm. Delivery to an inbox remains unproven.

The email cap limits notifications. Separate controls limit the questions that trigger model calls.

**Reference (not spoken):**
- The notifier is deployed in development. A production review owner and alert address remain open.
- Sources: infra/constructs/feedback-notify-construct.ts; src/modules/serving/feedback-handler.ts; src/modules/serving/feedback-notify.ts; docs/RUNBOOK.md.
-->
