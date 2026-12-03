---
layout: default
---

<div class="sec">9 · The full architecture</div>

# Ask the Docs system: the full architecture

<div class="w-map"><CoreMap focus="whole" /></div>

<style>
/* The map keeps its full 800 px; a little less top padding gives the 1-line caption clear space below. */
.slidev-layout { padding-top: 22px; }
.w-map { width: 800px; margin: 0 auto; }
</style>

<!--
So here is the whole system again, with every phase lit.

An edited page starts at the bottom left. ImportSource finds the edit on the schedule, writes the page and its metadata file into the corpus bucket, and puts a small indexRequest on SQS. IndexSource takes the Source lock, runs the Knowledge Base ingestion job, and Titan V2 turns the page's chunks into vectors in S3 Vectors.

A question starts at the top left. Backstage, or the agent skill, sends it through API Gateway to the Query Lambda. The Lambda checks the limits, embeds the question, runs a hybrid search against those same vectors, and sends up to 12 chunks to the model. The citation and grounding checks decide whether the answer goes back, and every answer leaves an audit record. If the reader disagrees, the thumbs-down travels along the bottom band to an email.

That's what is built today. Next, what it makes possible.

**Reference (not spoken):**
- CoreMap focus "whole": every phase at full strength, nothing highlighted, no trace.
- Section 9 holds only this recap (owner R7-1 removed the 2 evaluation slides, 2026-12-03). It closes the build story of sections 4 to 8, so it keeps its own section label instead of opening "Next steps".
- Sources: components/anim/CoreMap.vue; sections 5 to 8 of this talk.
-->
