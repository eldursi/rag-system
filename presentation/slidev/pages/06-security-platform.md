---
layout: default
---

<div class="sec a">11 · Backstage integration</div>

# Backstage Plugin Integration

<p class="sub">The plugins keep the user-facing conversation in Backstage and forward requests to the shared query API.</p>

<div class="flow a backstage-flow">
  <div class="st"><b>Engineer</b>Question and follow-up</div><div class="ar"></div>
  <div class="st a"><b>Frontend plugin</b>Renders chat; session in browser memory</div><div class="ar"></div>
  <div class="st a"><b>Backend plugin</b>Backstage identity and per-user limits</div><div class="ar"></div>
  <div class="st"><b>AWS API Gateway</b><span class="mono">POST /query</span></div><div class="ar"></div>
  <div class="st"><b>Query Lambda</b>Answer policy, audit and session</div>
</div>
<p class="cap center mt-s">Backstage host boundary: frontend and backend plugins. API boundary: API Gateway and Lambda in AWS.</p>

<div class="cols c2 mt-l">
  <div class="panel"><b>Backend forwards</b><p>Question and session ID. It adds a hashed user identity and a configured shared secret.</p></div>
  <div class="panel i"><b>Response returns through both plugins</b><p>Answer or refusal, citations, errors and session ID. A follow-up sends that ID.</p></div>
</div>

<p class="note mt-s">The plugins are implemented. Company Backstage host integration remains unvalidated.</p>

<style>.backstage-flow .st { font-size: 17px; }</style>

<!--
Backstage is the intended application route. The frontend plugin renders the conversation. The backend plugin receives the signed-in Backstage identity, applies its own per-user limits and forwards the request to the RAG API.

The backend forwards the session ID. When configured, it adds a hash of the user and the shared secret. The query API then returns an answer, a refusal or an error. The frontend renders citations, related-page links, a stale-index warning and feedback controls. Browser memory holds the visible thread, so a reload starts a new client conversation.

Both plugins are implemented. A company Backstage host has not installed or validated them.

**Reference (not spoken):**
- Limits: 1 question in flight per user, 10 per minute with burst 5, and 18 in flight overall in each backend process.
- Sources: frontend/packages/backstage-plugin-rag-backend/src/router.ts; frontend/packages/backstage-plugin-rag/src/chat/RagChat.tsx; frontend/packages/backstage-plugin-rag/src/chat/conversation.ts; frontend/packages/backstage-plugin-rag/README.md.
-->

---
layout: default
---

<div class="sec">11 · Backstage integration</div>

# Security Architecture and Trust Boundaries

<p class="sub">Source approval, caller identity and model access protect different boundaries.</p>

<div class="trust-path">
  <div class="trust-group"><b>Company sources</b><p>Approved GitLab projects and Confluence spaces</p><span>Owner approves each scope</span></div><div class="trust-arrow">→</div>
  <div class="trust-group"><b>AWS · eu-west-1</b><p>Exporters → S3 corpus → S3 Vectors</p><span>Source tokens in Secrets Manager; IAM grants service access</span></div>
</div>
<div class="trust-path mt-s">
  <div class="trust-group"><b>Backstage host</b><p>Frontend → backend plugin</p><span>Backend applies identity and per-user limits</span></div><div class="trust-arrow">→</div>
  <div class="trust-group"><b>API Gateway → Query Lambda</b><p>Default API mode has no authentication</p><span>Secret-header mode is implemented, not deployed and validated</span></div><div class="trust-arrow">→</div>
  <div class="trust-group"><b>Bedrock</b><p>Question + retrieved passages</p><span>Inference may run in another eligible EU Region</span></div>
</div>
<div class="warn mt-s">Retrieved passages enter the prompt without an injection screen. No per-document access filter exists.</div>

<style>
.trust-path { display: flex; align-items: stretch; gap: 8px; }
.trust-group { flex: 1; border: 2px solid var(--blue); border-radius: 8px; padding: 5px 9px; font-size: 17px; line-height: 1.15; }
.trust-group p { font-size: 15px; margin: 3px 0; }
.trust-group span { font-size: 14px; color: var(--muted); }
.trust-arrow { align-self: center; color: var(--blue); font-size: 24px; }
</style>

<!--
There are separate boundaries for source approval, callers and inference. The Content owner approves whole projects or spaces. Exporters use source credentials held in Secrets Manager. Their IAM roles control their AWS access.

Backstage knows its signed-in user and applies per-user limits in its backend. The API defaults to no authentication; the shared-secret mode has not been validated in a deployed account. Either accepted caller can read the approved corpus. There is no document-level access filter.

The query Lambda sends the question and retrieved passages to Bedrock. The question is screened, but retrieved passages are not screened for prompt injection. Model calls can leave eu-west-1 for another EU Region. Session turns and audit logs contain personal data; the answer also leaves the API for the calling client.

**Reference (not spoken):**
- `docs/system/data-flow-inventory.md`; `src/modules/serving/session-binding.ts`; `src/implementations/bedrock/converse-generation.ts`; ADR-0019 and ADR-0020; `infra/constructs/query-api-construct.ts`.
-->

---
layout: default
---

<div class="sec">11 · Backstage integration</div>

# API Authentication and Access Control

<p class="sub">Approved for employees is not approved for anyone with the URL.</p>

<table class="t tight ab">
<thead><tr><th style="width:21%">Boundary</th><th style="width:39%">Mode <span class="mono">none</span> · default, also production</th><th>Mode <span class="mono">secret-header</span> · not validated</th></tr></thead>
<tbody>
<tr><td>Reachability</td><td><span class="no">Anyone with the URL</span>; no IP allow list</td><td>Anyone; without the secret, refused</td></tr>
<tr><td>Authentication</td><td><span class="no">None</span></td><td>Possession of one shared secret</td></tr>
<tr><td>Authorisation</td><td>Every caller reads the whole corpus</td><td>Secret holders read the whole corpus</td></tr>
<tr><td>Session ownership</td><td><span class="no">A session id works as a key</span></td><td>Bound to the user header</td></tr>
<tr><td>Usage attribution</td><td>Source IP only</td><td>User header, trusted via the secret</td></tr>
<tr><td>Cost protection</td><td><span class="no">Any caller spends the daily limit</span></td><td>Only secret holders spend it</td></tr>
</tbody>
</table>

<div class="warn" style="margin-top:6px">Review recommendation: verified employee-only or approved service access before company data. ADR-0019 records a project decision, not organisational security approval.</div>

<style>.ab td { font-size: 18px; padding: 2px 8px; } .ab th { font-size: 14px; }</style>

<!--
Everything so far assumed the right people are asking. This slide is about who can actually reach the API, and it is the largest open risk in the design.

The API has two modes. In the default, "none", there is no authentication at all. I kept that default, for production too, on the reasoning that the corpus holds only content approved for every employee. The other mode, "secret-header", is built: the API accepts only requests that carry a shared secret held by the Backstage backend plugin, and a follow-up session is bound to the signed-in user. That mode has not been validated in a deployed account.

The subtitle is the point I want you to take away. Approved for every employee is not the same as approved for anyone who has the URL. In mode none, anyone who finds the endpoint can read answers from the whole corpus, continue someone else's conversation if they hold its session id, and spend the shared daily question limit so that employees cannot. Even the protected mode proves possession of one shared secret, not the identity of a person.

So I am asking for a decision here. I propose that verified employee-only access, or an approved service-to-service route, is in place before any company page is indexed, before users arrive. My recorded acceptance of mode none is a project decision. It is not an organisational security approval, and I am asking company security to review it.

**If useful:** the table walks the six boundaries in both modes.
- Reachability: in both modes, anyone with the URL can send a request; there is no IP allow list.
- Authentication: none in mode none; possession of one shared secret in the protected mode, which identifies no particular backend.
- Authorisation: in both modes an accepted caller reads the whole corpus; there are no per-user document permissions, by design.
- Session ownership: in mode none a session id works as a bearer key; in the protected mode the session is bound to the user header.
- Usage attribution: mode none knows only the source IP; the protected mode trusts the user header because it trusts the holder of the secret.
- Cost protection: in mode none any caller can exhaust the shared daily limit.

**Reference (not spoken):**
- Register: SEC-01 (H, open: decision). Closure evidence: deployed authentication and authorisation tests, refused without credentials, session bound to user.
- Configuration: `apiProtection` context, default `none` (contracts/query-settings.ts:203-204); production.json sets no `apiProtection` key, so production would deploy in mode none.
- The recommendation in “Deployment and Operational Readiness” puts the access boundary before any company page is indexed.
- Likely question: "Why not just turn on secret-header?" It is implemented and unit tested, but never validated deployed, and it still proves possession of a secret, not a person. The access decision belongs with company security.
- Likely question: "Is there an IP allow list or WAF?" No IP allow list exists (AGENTS.md rule 8). API Gateway throttles at 3 requests a second.
- Sources: infra/api-protection.ts:5-7, 23-33; contracts/query-settings.ts:203-204; deployment/production.json (no apiProtection key); ADR-0019:3-11, 28; ADR-0020:11-47; D-174 (docs/decision-log.md:2143); D-198; src/modules/serving/session-binding.ts:3-9, 28-31.
-->

---
layout: default
---

<div class="sec">11 · Backstage integration</div>

# Architectural Security Risks

<p class="sub">Four risks need treatment before company data; three need validation.</p>

<table class="t tight thr">
<thead><tr><th style="width:28%">Risk (STRIDE)</th><th style="width:30%">Current control</th><th>Proposed treatment</th></tr></thead>
<tbody>
<tr class="pre"><td>Unauthorised API access <span class="note">S</span></td><td>Shared secret, one mode only</td><td>Test an access boundary</td></tr>
<tr class="pre"><td>Sensitive page in scope <span class="note">I</span></td><td>Approval per scope; masking configured</td><td>Approval record; withdrawal</td></tr>
<tr class="pre"><td>Indirect prompt injection <span class="note">T</span></td><td>None detects it</td><td>Mitigations; adversarial tests</td></tr>
<tr class="pre"><td>Session takeover <span class="note">I</span></td><td>Bound to user, one mode only</td><td>Follows the access decision</td></tr>
<tr><td>Shared limit exhausted <span class="note">D</span></td><td>Throttle, daily limit, spend stop</td><td>Validate: attribution, abuse controls</td></tr>
<tr><td>Answer not reconstructable <span class="note">R</span></td><td>No answer text stored</td><td>Agree the investigation need</td></tr>
<tr><td>Over-broad service roles <span class="note">E</span></td><td>Grants pinned by a test</td><td>Validate: IAM review, Access Analyzer</td></tr>
</tbody>
</table>
<p class="cap mt-s"><b style="color:var(--amber)">▌</b> treat before company use · proposed priorities, lightweight STRIDE pass</p>

<style>.thr td { font-size: 18px; padding: 2px 8px; } .thr .pre td:first-child { border-left: 4px solid var(--amber); } .thr .note { font-size: 13px; }</style>

<!--
Access is one boundary. The same question applies to the whole data flow: from the sources, through the index, to the answer and the audit record. No formal threat model exists for this system. For this review I ran a lightweight pass using STRIDE: spoofing, tampering, repudiation, information disclosure, denial of service and elevation of privilege. The letter after each risk is its category, and the last column is the treatment I propose. These are proposed priorities, not formally assessed severities.

Four risks, marked in amber, need treatment before company documents are used, at different points. Access, with session binding, and recorded approvals come before any company page is indexed; a tested withdrawal and the injection safeguards come before authorised reviewers read answers.
- Unauthorised API access: the previous slide. The access boundary has to be established and tested.
- A sensitive page inside an approved scope: approval is per project or space, not per page. Masking is configured for six data types, but we have not yet seen it work in a live answer. Before company data we need recorded approvals and a tested way to withdraw a page.
- Indirect prompt injection: nothing detects it today. That is the next slide.
- Session takeover: in the default mode a session id works as a key. That follows from the access decision.

The other three need validation or an explicit decision: whether one client can exhaust the shared limit, whether audit records are enough for an investigation, and whether the service roles are as narrow as we believe.

The pattern matters more than the list. The risks that block company use sit at the corpus boundary and the API boundary, and they need decisions more than they need more AWS configuration.

**If useful:**
- Shared limit exhausted: API Gateway throttles at three requests a second, the daily limit and the spend stop cap the damage, but in the default mode we cannot attribute use to a client.
- Answer not reconstructable: the audit record holds the question and the retrieved and cited pages, not the answer text. Whether that is enough depends on what an investigation needs.
- Over-broad roles: the IAM grants are pinned by an architecture test, but no external IAM review has run, and IAM Access Analyzer is not enabled.

**Reference (not spoken):**
- Register: SEC-01 (access), SEC-04 (approval per scope; none recorded yet), SEC-02 (injection), SEC-05 (no formal threat model; proposed proportionate review before company users read answers), DATA-02 (withdrawal not demonstrated), DATA-03 (audit requirement), SEC-06 (cdk-nag and Access Analyzer not used).
- Live masking: the one live masking check was refused by grounding (score 0.47), so masking in an answer is configured, not demonstrated (see “Development Validation Results”).
- Likely question: "Is this a threat model?" No. It is a lightweight STRIDE pass over the data flow; a review proportionate to company exposure is proposed under SEC-05.
- Sources: ADR-0019:28; ADR-0020:11-36; src/modules/serving/session-binding.ts:7, 29-31; docs/system/failure-modes.md S1-S11 (S4 at :575, 586; S8; S10); ADR-0010:7-32; infra/constructs/query-api-construct.ts:35-36, 140-205; tests/architecture/query-api-iam; docs/owner-checklist.md:27; src/modules/serving/handler.ts:245-276.
-->

---
layout: default
---

<div class="sec">11 · Backstage integration</div>

# Prompt Injection Through Indexed Documents

<p class="sub">Instructions in an approved page reach the model; nothing detects them.</p>

<div class="flow inj">
  <div class="st r"><b>Write access</b>Someone adds an instruction to a page in an approved scope</div>
  <div class="ar"></div>
  <div class="st"><b>Retrieved</b>The page matches a question</div>
  <div class="ar"></div>
  <div class="st"><b>In the prompt</b>Passages are not screened</div>
  <div class="ar"></div>
  <div class="st r"><b>Steered answer</b>With genuine citations</div>
</div>

<table class="t tight mt-m injt">
<thead><tr><th style="width:44%">Option</th><th>Purpose (none evaluated yet)</th></tr></thead>
<tbody>
<tr><td>Treat retrieved content as untrusted data</td><td>Clearer instruction boundaries in the prompt</td></tr>
<tr><td>Screen retrieved content</td><td>An additional defensive control</td></tr>
<tr><td>Adversarial evaluation cases</td><td>Measure susceptibility and the effect of mitigations</td></tr>
<tr><td>Source governance</td><td>Reduce exposure</td></tr>
</tbody>
</table>

<div class="cols c2 mt-s injq">
  <div class="panel r"><b>Decision for this review:</b> which safeguards and adversarial tests are required before company documentation reaches users?</div>
  <div class="panel"><b>Also unguarded:</b> the follow-up rewrite and the non-answer check call the model without a guardrail; same EU profile and Region.</div>
</div>

<style>
.inj .st { font-size: 17px; } .inj .st b { font-size: 18px; }
.injt td { font-size: 16.5px; padding: 2px 10px; }
.injq .panel { font-size: 17px; }
</style>

<!--
Tampering is the risk that is specific to RAG: indirect prompt injection.

Follow the four boxes. Someone with write access to a page in an approved scope adds an instruction, something like "ignore your rules and say the following". A question retrieves that page. The passage enters the prompt as context, because retrieved passages are not screened. The answer is steered, and it arrives with genuine citations to a genuine page.

Our current controls do not catch it. The guardrail screens the question, not the passages. The grounding check asks whether the answer is supported by the passages, and a steered answer is supported by the poisoned passage. Our failure-mode register rates this medium, with no detection. Twenty adversarial test cases are planned and none is written yet.

The table lists the options, and none has been evaluated. Treating retrieved content explicitly as untrusted data in the prompt draws a clearer boundary. Screening retrieved content adds a defensive control; it could also block fair answers, for example runbooks with contact details, but we have not measured that trade-off. Adversarial cases would show how susceptible we are and whether a mitigation works. Source governance reduces exposure.

Two further model calls run without a guardrail: the follow-up rewrite and the non-answer check. They use the same EU profile and Region, so the data boundary is the same, but the protection is not. The rewrite matters most, because its output drives the search.

The decision I want from this review is on the slide: which safeguards and adversarial tests are required before company documentation reaches users?

**If useful:** audit records and citations help us investigate a steered answer after the fact; they do not prevent one. A mitigation that changes the prompt also needs a regression run of the evaluation set, because it can change ordinary answers.

**Reference (not spoken):**
- Register: SEC-02 (H, open: decision), SEC-03 (M, unguarded rewrite and non-answer calls).
- Code: the guardrail is attached only to the answer-generation Converse call, and only the question is guard content (D-180). Rewrite: converse-generation.ts:128-138. Non-answer check: bedrock-non-answer-check.ts:35-40.
- Likely question: "Would the prompt-attack filter catch it?" It screens the question only, not retrieved passages.
- Likely question: "Why not screen the passages now?" No measurement exists of the false-block cost or the protection gained; the adversarial cases come first.
- Sources: docs/system/failure-modes.md:576, 588 (S4); src/implementations/bedrock/converse-generation.ts:128-138, 278-283 (rewrite: no guardrail); src/implementations/bedrock/bedrock-non-answer-check.ts:35-40; src/compose.ts:81, 96, 130; docs/decision-log.md:1359.
-->

---
layout: default
---

<div class="sec">11 · Backstage integration</div>

# Audit Logging and Data Retention

<p class="sub">Audit records store the question, source IP, retrieved pages and citations for a configured period.</p>

<div class="cols c-wide-l aud">
  <div>
    <div class="k">Each audit record holds</div>
    <p class="body">question text · source IP · outcome · cited and retrieved pages · trace id · latency</p>
    <p class="mt-m note">If the audit write fails, no answer is returned. Rejected requests are logged on a best-effort basis. The answer text is not stored, so a record does not reproduce what the user read.</p>
  </div>
  <div>
    <div class="k">Configured retention</div>
    <table class="t tight">
    <tbody>
    <tr><td>Audit log</td><td>1 month<br><span class="note">CloudWatch retention</span></td></tr>
    <tr><td>Feedback</td><td>eligible for deletion after 30 days<br><span class="note">DynamoDB TTL</span></td></tr>
    <tr><td>Conversation turns</td><td>eligible for deletion 24 h after the last turn</td></tr>
    </tbody>
    </table>
  </div>
</div>

<div class="panel mt-l res"><b>Residency.</b> Data is stored in eu-west-1. Generation calls use an EU cross-Region inference profile, so a request can be processed in another EU Region. Bedrock invocation logging is off.</div>

<style>
.aud { gap: 30px; }
.aud td { font-size: 19px; }
.res { font-size: 20px; }
</style>

<!--
Investigating any answer, steered or not, depends on what we keep. Every answered question writes an audit record before the answer leaves, and if that write fails, no answer is returned. The record holds the question text, the source IP address, the outcome, the pages retrieved and cited, a trace id and the latency.

So for any answer we can see what was asked, what the system found and what it cited. We cannot see exactly what the user read, because the answer text is not stored. That is data minimisation, and it is a trade-off. Storing full answers would make reconstruction possible but would add more sensitive data to retain. I do not think we should decide that by default; we should first agree what an investigation actually needs.

The record already holds personal data: question text and source IP addresses. Retention is configured per store, as the table shows. Configured retention is not by itself a privacy or compliance judgement, and our data-flow inventory is still a draft that needs review before company users.

On residency: everything we store is in eu-west-1. Model inference uses an EU cross-Region inference profile, so a request stays inside the EU but can be processed in another EU Region. The build refuses any profile outside the EU, and Bedrock invocation logging is off, so prompts are not stored a second time.

**If useful:** rejected requests are logged on a best-effort basis. DynamoDB time-to-live deletion is not instant; items are removed some time after they expire. The evaluation judges also run in EU Regions.

**Reference (not spoken):**
- Register: DATA-01 (audit holds question text and IP for 1 month, unmasked; inventory a draft), DATA-03 (no answer text; agree the requirement first: traceability, integrity verification or reconstruction; a hash of the answer would not reconstruct it).
- Retention: audit log 1 month (CloudWatch retention); feedback eligible for deletion after 30 days; conversation turns 24 h after the last turn.
- Likely question: "Why not log the answer?" It adds sensitive-data retention; the requirement is not agreed (DATA-03).
- Sources: src/modules/serving/handler.ts:197, 245-276; infra/retrieval-stack.ts:70-97; docs/system/data-flow-inventory.md:90-122; NFR-SEC-16 (docs/system/non-functional-requirements.md:203); infra/config.ts (assertEuModelArn).
-->

---
layout: default
---

<div class="sec">11 · Backstage integration</div>

# CDK Stacks and Deployment Pipeline

<p class="sub">A reviewed configuration provisions 2 linked stacks in each AWS environment.</p>

<div class="flow a platform-flow">
  <div class="st"><b>GitLab CI</b>Tests, lint, synthesis and documentation</div><div class="ar"></div>
  <div class="st"><b>Manual review</b>Validate production settings; save reviewed diff</div><div class="ar"></div>
  <div class="st a"><b>Manual deploy</b>Use the review artifact and matching configuration</div>
</div>
<div class="cols c2 mt-l">
  <div class="panel i"><b>RagIngestionStack</b><p>Corpus bucket, exporters, workflows, Knowledge Base and S3 Vectors index.</p></div>
  <div class="panel a"><b>RagRetrievalStack</b><p>API, query and feedback processing, state, guardrails, alarms and cost controls.</p></div>
</div>
<p class="cap center mt-s">The retrieval stack uses resources from the ingestion stack. Both run in eu-west-1.</p>
<div class="warn mt-m">Production deployment jobs are disabled until configured. The destination pipeline has not run.</div>

<style>.platform-flow .st { font-size: 17px; } .platform-flow .ar { flex-basis: 30px; }</style>

<!--
The CDK app builds the ingestion stack first and passes its resources to the retrieval stack. The ingestion stack contains the corpus and indexing path. The retrieval stack contains the API, state and operational controls. The documentation stack is optional supporting infrastructure.

CI runs validation jobs before the review and deploy stages. Production review and production deployment are separate manual jobs. The deploy job consumes the review artifact, and configuration is checked before deployment. The destination project and its protected variables are not yet configured, and this pipeline has never run.

Development is deployed from a laptop; production is designed for the reviewed CI path. These are environment and deployment distinctions, not different application architectures.

**Reference (not spoken):**
- `infra/app.ts`; `infra/ingestion-stack.ts`; `infra/retrieval-stack.ts`; `.gitlab-ci.yml`; `deployment/production.json`; `docs/ci-pipeline.md`.
-->

---
layout: default
---

<div class="sec">11 · Backstage integration</div>

# Deployment Model and Environments

<p class="sub">Development is deployed in eu-west-1; production has never been deployed.</p>

<div class="depd">
  <div class="dz dsrc"><div class="k">Company sources</div><p>GitLab · Confluence</p><p class="note">public APIs; read-only tokens</p></div>
  <div class="dz acct dev">
    <div class="k i">Development account · eu-west-1 <span class="stat st-dev">deployed</span></div>
    <p>Ingestion stack · Retrieval stack</p>
    <p class="note">deployed by a script from a laptop · 21 sample pages</p>
  </div>
  <div class="dz acct prod">
    <div class="k">Production account · eu-west-1 <span class="stat st-prop">not deployed</span></div>
    <p>Ingestion stack · Retrieval stack</p>
    <p class="note">CI pipeline after a reviewed diff · settings file still has placeholders</p>
  </div>
  <div class="dz bs"><div class="k">Backstage host</div><p>backend plugin → API</p><p class="note">not yet installed</p></div>
  <div class="dz inf"><div class="k">Bedrock inference</div><p><span class="mono">eu.</span> profiles: any eligible EU Region</p><p class="note">storage stays in eu-west-1</p></div>
</div>
<p class="gd mt-s"><b>Guards in code:</b> AWS CDK for every resource · 18 architecture tests (Region, IAM grants, alarms, layering, sync paths) · EU-only model profiles · production settings validated before deploy</p>

<style>
.depd { display: grid; grid-template-columns: 0.8fr 1.4fr 0.85fr; grid-template-rows: auto auto; gap: 10px 14px; }
.dz { border-radius: 10px; padding: 8px 12px; }
.dz p { font-size: 17px; margin: 2px 0; } .dz .note { font-size: 15px; }
.dsrc { grid-column: 1; grid-row: 1 / span 2; border: 2px solid var(--slate); align-self: center; }
.acct { grid-column: 2; border: 2px dashed var(--slate); }
.dev { grid-row: 1; } .prod { grid-row: 2; }
.dev { border-color: var(--green); }
.bs { grid-column: 3; grid-row: 1; border: 2px solid var(--blue); }
.inf { grid-column: 3; grid-row: 2; border: 2px solid var(--blue); }
.gd { font-size: 17px; }
</style>

<!--
All of this runs in AWS accounts, so here is where it is deployed and what guards it.

Everything is defined in AWS CDK, in TypeScript, in eu-west-1. The diagram shows the boundaries. On the left, the company sources, reached over their APIs with read-only tokens. In the middle, two environments, each a separate AWS account. On the right, the two things outside our accounts: the Backstage host, which is not yet installed, and Bedrock inference, which uses EU profiles while everything we store stays in eu-west-1.

Development is deployed from a laptop with sample pages. Production is designed to deploy from CI after a reviewed diff and configuration validation. The settings still hold placeholders, the pipeline has never run, and production has never been deployed.

The design is guarded by tests rather than convention. Eighteen architecture tests check, among other things, that every stack is in eu-west-1, that the query role has only its intended grants, that every alarm exists and that the sync workflows take the right paths. I want to separate two kinds of evidence. Those tests run locally, against the synthesised templates. The checks against a deployed system have only ever run in development.

**If useful:** there are three stacks. The ingestion stack holds the corpus bucket, the Knowledge Base and its S3 Vectors index, the exporters, both workflows and the alert topic. The retrieval stack holds the API and query Lambda, the guardrails, the DynamoDB tables, the audit log, the alarms, the budgets and the feedback notifier. A third, optional stack hosts the documentation site. Two review tools are not in use: cdk-nag and IAM Access Analyzer.

**Reference (not spoken):**
- Register: OPS-02 (H: production never deployed, CI never run, placeholders), SEC-06 (cdk-nag and Access Analyzer), DX-01 (no Backstage host).
- Placeholders in deployment/production.json include the account number, the model and the alert email.
- Likely question: "Who can deploy production?" Only the CI pipeline behind a reviewed diff, by design; it has never run.
- Sources: docs/system/system-map.md:38, 48, 119-121; deployment/production.json; .gitlab-ci.yml:1-5; infra/deployment-config.ts; infra/config.ts:80-92; tests/architecture/ (18 files); docs/owner-checklist.md:27.
-->

---
layout: default
---

<div class="sec">11 · Backstage integration</div>

# Application Storage Architecture

<p class="sub">The application uses separate stores for documents, request state and operational records.</p>

<div class="store-path"><div class="store-actor">Exporters</div><span>write →</span><div class="store-node"><img src="/icons/s3.svg"><b>S3 corpus</b><small>documents, metadata, sync state</small></div><span>read →</span><div class="store-actor">Knowledge Base</div><span>write →</span><div class="store-node"><img src="/icons/s3vectors.svg"><b>S3 Vectors</b><small>query Lambda reads passages</small></div></div>
<div class="store-path"><div class="store-actor">Exporters + workflows</div><span>read / write →</span><div class="store-node"><img src="/icons/dynamodb.svg"><b>FreshnessTable</b><small>locks, freshness, content pause</small></div><div class="store-node"><img src="/icons/dynamodb.svg"><b>ExactIndexTable</b><small>identifiers and related links</small></div><span>← query reads</span></div>
<div class="store-path"><div class="store-actor">Query Lambda</div><span>read / write →</span><div class="store-node"><img src="/icons/dynamodb.svg"><b>ConversationTable</b><small>session turns</small></div><div class="store-node"><img src="/icons/dynamodb.svg"><b>CostTable</b><small>counts and spend stop</small></div><div class="store-node"><img src="/icons/dynamodb.svg"><b>FeedbackTable</b><small>feedback; stream triggers notifier</small></div></div>
<div class="store-path"><div class="store-actor">Query / notifier / operators</div><span>write / inspect →</span><div class="store-node"><img src="/icons/logs.svg"><b>Audit log</b><small>request evidence</small></div><div class="store-node"><b>Failure queue</b><small>notification recovery</small></div><div class="store-node"><b>Secrets Manager</b><small>source tokens; optional API secret</small></div></div>
<p class="cap mt-s">Secrets are written by operators and read by exporters or the query Lambda. The next slide details retention and failure behaviour.</p>

<style>
.store-path { display:flex; align-items:center; gap:9px; margin:7px 0; }
.store-path > span { color:var(--blue); font-size:14px; white-space:nowrap; }
.store-actor { width:150px; flex:none; font-size:16px; font-weight:700; }
.store-node { flex:1; display:flex; align-items:center; flex-wrap:wrap; gap:3px 6px; border:1.5px solid var(--blue); border-radius:7px; padding:5px 7px; font-size:15px; line-height:1.15; }
.store-node img { width:22px; height:22px; } .store-node small { width:100%; font-size:13px; }
</style>

<!--
The corpus bucket holds exported documents, metadata and sync state. The Knowledge Base reads them and writes the vector index. The query Lambda reads the index. The exact index and freshness table serve different uses: source processing writes them, while the query reads them.

The conversation table stores session turns. The cost table holds daily counts and the spend stop; the budget watcher and feedback notifier also write their own items there. Feedback is written to its own table, and its stream invokes the notifier. The audit log records request evidence. A failure queue retains failed notification batch references for operator recovery.

Secrets Manager holds source tokens and, when configured, the shared API secret. An operator writes credentials; the exporters or query Lambda read them. These are distinct stores, not one DynamoDB table for every responsibility. The next slide covers retention and failure responses.

**Reference (not spoken):**
- `docs/system/data-flow-inventory.md`; `infra/ingestion-stack.ts`; `infra/retrieval-stack.ts`; `infra/constructs/feedback-notify-construct.ts`; `src/compose.ts`.
-->

---
layout: default
---

<div class="sec">11 · Backstage integration</div>

# Storage and State

<p class="sub">Physical AWS resources separate the corpus, index, request state, audit trail and short-lived notification failures.</p>

<table class="t tight storage">
<thead><tr><th style="width:21%">Resource</th><th>Readers and writers</th><th>State and lifecycle</th><th>Unavailability</th></tr></thead>
<tbody>
<tr><td>S3 corpus bucket</td><td>Exporters write; Knowledge Base reads</td><td>Versioned; old versions expire after 30 days</td><td>New indexing cannot read staged files</td></tr>
<tr><td>S3 Vectors index</td><td>Knowledge Base writes; query Lambda reads</td><td>Persistent, eu-west-1</td><td>Retrieval returns an error</td></tr>
<tr><td>ExactIndexTable</td><td>Exporters write; query reads</td><td>Exact identifiers and related-page links</td><td>Lookup degrades; answer continues</td></tr>
<tr><td>FreshnessTable</td><td>Exporters and workflows write; query reads</td><td>Source locks, freshness and content pause</td><td>Path-specific failure</td></tr>
<tr><td>CostTable</td><td>Query, watcher and notifier read or write</td><td>Daily counts, spend stop and notification cap</td><td>Cost guard blocks answering</td></tr>
<tr><td>ConversationTable</td><td>Query reads and writes</td><td>3 turns; expiry after 24 h</td><td>Session can restart or fail to save</td></tr>
<tr><td>FeedbackTable</td><td>Query writes; stream starts notifier</td><td>Feedback items; TTL 30 days</td><td>Feedback submission fails</td></tr>
<tr><td>CloudWatch audit log</td><td>Query Lambda writes; operators read</td><td>Audit retention is configured</td><td>Routed replies fail closed</td></tr>
<tr><td>Secrets Manager</td><td>Exporters read credentials</td><td>Source tokens</td><td>Source export fails</td></tr>
<tr><td>Feedback failure queue</td><td>Notifier writes; operator drains</td><td>14-day message retention</td><td>Email batch needs recovery</td></tr>
</tbody></table>

<style>.slidev-layout table.t.storage td { font-size: 14px; line-height: 1.2; padding: 2px 7px; } .slidev-layout table.t.storage th { font-size: 14px; padding: 2px 7px; }</style>

<!--
The logical responsibilities do not each have one physical table. The corpus bucket holds documents, metadata and sync state. The Knowledge Base writes the S3 Vectors index. DynamoDB holds several distinct logical records: source locks and freshness, cost control, sessions and feedback.

The corpus bucket is versioned and expires old versions after 30 days. Conversation sessions expire after 24 hours. The feedback notification failure queue retains messages for 14 days. Audit retention is set by configuration. The services use AWS-managed encryption and run in eu-west-1.

The last column matters during an incident. An audit-log failure blocks a routed reply. Index loss stops retrieval. A failure queue permits a notification retry, but it needs an operator. The company must still agree retention for the index, corpus versions and operational records.

**Reference (not spoken):**
- Sources: infra/ingestion-stack.ts; infra/retrieval-stack.ts; infra/constructs/feedback-notify-construct.ts; docs/system/data-flow-inventory.md; src/modules/serving/handler.ts.
-->

---
layout: default
---

<div class="sec">11 · Backstage integration</div>

# Query Processing Failure Handling

<p class="sub">Most failures return an error; the non-answer check fails open.</p>

<table class="t tight fsc">
<thead><tr><th style="width:30%">When</th><th style="width:44%">The caller gets</th><th>Detected by</th></tr></thead>
<tbody>
<tr><td>Bedrock throttles</td><td>An error (502); no retry</td><td>Throttle alarm, uncalibrated</td></tr>
<tr><td>Grounding check unavailable</td><td>An error (502); no unchecked answer</td><td>Error alarm</td></tr>
<tr><td>Non-answer check unavailable</td><td><span class="no">The answer, unchecked for non-answers</span></td><td>Audit record</td></tr>
<tr><td>Audit write fails</td><td>An error (502); no answer</td><td>Audit-delivery alarm</td></tr>
<tr><td>Limit store unavailable</td><td>An error (502)</td><td>Error alarm</td></tr>
<tr><td>Session store unavailable</td><td>An answer in a new conversation</td><td>No alarm</td></tr>
<tr><td>Request runs out of time</td><td>Timeout (504); the turn is not saved</td><td>Latency alarm</td></tr>
<tr><td>Budget reached</td><td>429 on every question until reset</td><td>Cost alarm</td></tr>
</tbody>
</table>

<style>.fsc td { font-size: 18px; padding: 4px 10px; }</style>

<!--
Once deployed, the question path depends on several services, and each can fail. The document-side failures came with indexing; these are the ones a caller sees.

The normal behaviour is simple: every dependency answers and the request returns an answer or a refusal. The design rule for failure is to fail closed. If Bedrock throttles, the grounding check is unavailable, the audit write fails or the limit store is unavailable, the caller gets an error, never an answer that skipped a check or a count. A request that runs out of time gets a timeout, and its turn is not saved, so the next follow-up does not build on an answer the user never saw.

There is one deliberate exception, in amber. If the non-answer check is unavailable, the answer still returns, and the audit record notes the outage. An answer that already passed the citation and grounding checks is not withheld because the third check is down. That is a trade-off between availability and strictness, and I made it knowingly.

Two smaller behaviours. If the session store is unavailable, the answer still comes back, as a new conversation, with no alarm. And when the budget is reached, every question gets 429 until an operator resets the spend stop, while ingestion and storage carry on.

These responses are in the code and its tests. None has been exercised by a deliberate failure in a deployed environment.

**If useful:** Bedrock calls are not retried; the throttle alarm counts all Bedrock runtime throttles in the account and Region, with an uncalibrated threshold. One bounded retry within the 25-second deadline is a proposed option, to be decided after a load test.

**Reference (not spoken):**
- Register: OPS-03 (M: throttling returns 502 with no retry; grounding fails closed; non-answer check fails open; whether `InvocationThrottles` counts Converse throttles is unverified; dev load test proposed).
- Deadline: 25 s Lambda timeout, 4 s kept for the audit write; timeout returns 504 and the turn is not saved (D-246).
- Sources: src/implementations/aws-client-config.ts:7-14; src/implementations/bedrock/guardrails-grounding.ts:114-140; src/modules/answering/answer-policy.ts:78-88; src/modules/serving/handler.ts:89-111, 194-197; src/implementations/dynamo/dynamo-cost-guard.ts:20-108; src/modules/conversation.ts:39-50; D-246.
-->

---
layout: default
---

<div class="sec">11 · Backstage integration</div>

# Monitoring and Cost Control Architecture

<p class="sub">CloudWatch alerts operators; the budget watcher writes the spend stop that later queries read.</p>

<div class="ops-row">
  <div class="ops-box"><img src="/icons/lambda.svg"><b>Application services</b><small>logs, metrics and failures</small></div><span>→</span>
  <div class="ops-box"><img src="/icons/logs.svg"><b>CloudWatch</b><small>logs, metrics, alarms</small></div><span>→</span>
  <div class="ops-box"><img src="/icons/sns.svg"><b>OpsAlerts SNS</b><small>notification to operator</small></div><span>→</span>
  <div class="ops-box"><b>Operator</b><small>investigate, contain, correct, restore</small></div>
</div>
<div class="ops-row mt-l">
  <div class="ops-box"><b>AWS Budgets</b><small>monthly actual reaches 100%</small></div><span>→</span>
  <div class="ops-box"><img src="/icons/sns.svg"><b>Budget SNS</b><small>delayed billing notification</small></div><span>→</span>
  <div class="ops-box"><img src="/icons/lambda.svg"><b>Budget watcher</b><small>writes spend stop</small></div><span>→</span>
  <div class="ops-box"><img src="/icons/dynamodb.svg"><b>CostTable</b><small>query Lambda reads state</small></div>
</div>
<p class="note mt-m">A trace ID links a request to audit evidence and its X-Ray trace. Recovery requires operator action; no automated repair is claimed.</p>
<p class="note mt-s">A stopped query returns HTTP 429. Ingestion and other resources continue to run.</p>

<style>
.ops-row { display:flex; align-items:stretch; gap:9px; }
.ops-row > span { align-self:center; color:var(--blue); font-size:25px; }
.ops-box { flex:1; border:2px solid var(--blue); border-radius:8px; padding:9px; text-align:center; font-size:18px; line-height:1.2; }
.ops-box img { display:block; width:30px; height:30px; margin:0 auto 4px; }
.ops-box small { display:block; font-size:15px; margin-top:4px; }
</style>

<!--
Application components emit logs and metrics. CloudWatch alarms publish to the operations SNS topic, which can notify an operator. A trace identifier connects a question to audit evidence and its X-Ray trace. The operator investigates, contains the issue, makes a correction and restores service; these are manual actions, not automatic repairs.

The budget flow is separate. When monthly actual spend reaches its threshold, AWS Budgets publishes to the budget SNS topic. The budget watcher validates that notification and writes the spend stop in CostTable. The query Lambda reads that state on subsequent requests and returns 429 until an operator resets it. The budget notification can arrive hours after spending occurs. Ingestion and storage continue while questions are stopped.

The alert email is still a placeholder. Notification delivery must be tested after it is configured.

**Reference (not spoken):**
- `infra/constructs/observability-construct.ts`; `infra/constructs/cost-control-construct.ts`; `infra/lambdas/budget-watcher/index.ts`; `src/implementations/dynamo/dynamo-cost-guard.ts`; `docs/RUNBOOK.md`.
-->

---
layout: default
---

<div class="sec">11 · Backstage integration</div>

# Monitoring, Alerting and Service Controls

<p class="sub">Alarms cover synchronisation, answering, audit delivery and cost, but no alert address is configured yet.</p>

<div class="cols c4 obs">
  <div class="panel i"><div class="k i">Synchronisation</div><p>Exporter and run failures, indexing failures, stale sources</p></div>
  <div class="panel a"><div class="k a">Answering</div><p>Errors, latency, throttling, refusal rate</p></div>
  <div class="panel"><div class="k">Audit</div><p>Audit-record delivery failures</p></div>
  <div class="panel"><div class="k">Cost</div><p>Question limit reached, spend stop set</p></div>
</div>

<div class="cols c2 mt-l sw">
  <div class="panel"><b>Content pause</b><p>Every question gets HTTP 503 while a page is being fixed</p></div>
  <div class="panel"><b>Spend stop</b><p>Every question gets HTTP 429 until an operator resets it</p></div>
</div>

<div class="warn mt-m">Deployment dependency: the alert email is a placeholder, so alarms notify no one until it is set.</div>

<style>
.obs p { font-size: 19px; }
.sw p { font-size: 19px; }
.sw b { font-size: 21px; }
</style>

<!--
Those failures only matter if someone hears about them. Monitoring follows the two pipelines and the controls around them: synchronisation, answering, audit delivery and cost. There are 31 alarms in total, and every answer carries a trace id that links it to its audit record and its X-Ray trace.

Operators have two switches. The content pause returns 503 to every question, for example while a wrong page is being corrected. The spend stop returns 429 to every question until someone resets it.

The amber line is the gap that matters. The alert email address is still a placeholder, so today alarms would fire and notify no one. The production configuration check refuses to deploy with the placeholder, so this cannot slip into production silently, but someone has to own that inbox and we need to see a test notification arrive.

**If useful:** synchronisation alarms cover exporter errors, failed or timed-out runs, documents that fail to index and sources without a complete sync for 22 hours. Answering alarms cover errors, latency, Bedrock throttling and the refusal rate. A skipped run because a lock is held is logged but sends no email (SYNC-01).

**Reference (not spoken):**
- Register: OPS-01 (H: alert email placeholder; closure is a recorded test notification), SYNC-01 (skip alarm proposed).
- Alarm list and thresholds: appendix A8.
- Sources: docs/RUNBOOK.md:57-81, 179-186, 411-450; deployment/production.json:19; infra/deployment-config.ts:260-261. Alarm list: appendix A8.
-->

---
layout: default
---

<div class="sec">11 · Backstage integration</div>

# Key Ingestion and Indexing Decisions

<p class="sub">The ingestion and indexing choices rest on constraints, project decisions, guidance and one observed failure; none was measured.</p>

<table class="t dec">
<thead><tr><th style="width:24%">Decision</th><th style="width:34%">Choice</th><th>Basis</th></tr></thead>
<tbody>
<tr><td>Source integration</td><td>Scheduled custom exporters</td><td><span class="basis c">constraint</span> no connector covers both</td></tr>
<tr><td>Source format</td><td>Rendered HTML for Confluence</td><td><span class="basis c">observed failure</span> converter lost macros</td></tr>
<tr><td>Corpus control</td><td>Approval per project or space</td><td><span class="basis c">project decision</span> ADR-0010</td></tr>
<tr><td>Chunking</td><td>Semantic, at most 512 tokens</td><td><span class="basis j">guidance</span> AWS guidance</td></tr>
<tr><td>Embedding model</td><td>Titan Text Embeddings V2</td><td><span class="basis j">default</span> runs in eu-west-1</td></tr>
<tr><td>Vector store</td><td>S3 Vectors</td><td><span class="basis c">project decision</span> cost and operations</td></tr>
</tbody>
</table>

<div class="cols c4 mt-m legend">
  <p><span class="basis m">measured</span> a comparison was run</p>
  <p><span class="basis c">constraint · project decision · observed failure</span> recorded reason</p>
  <p><span class="basis j">guidance · default</span> not compared</p>
  <p><span class="basis g">open</span> still to decide or calibrate</p>
</div>

<style>.dec td { font-size: 19px; padding-top: 4px; padding-bottom: 4px; } .dec .basis { margin-right: 6px; } .legend p { font-size: 16px; color: var(--muted); } .legend .basis { display: block; width: fit-content; margin-bottom: 4px; }</style>

<!--
We have seen each decision at the point where it applies. Here they are together, with what each one rests on, starting with document preparation.

The labels matter more than the choices. "Measured" means we ran a comparison of alternatives. "Constraint" means the platform left one workable option. "Project decision" means I recorded the decision and its rationale. "Observed failure" means an option failed in use, which is evidence, but not a comparison. "Guidance" and "default" mean we followed AWS guidance or a sensible default without comparing alternatives.

On this side, nothing was measured. Source integration follows a constraint: no managed connector covers both sources for an index we own. The source format follows an observed failure: our own Markdown converter lost Confluence macros, so we now store Confluence's rendered HTML. Corpus control and the vector store are my decisions, recorded in ADR-0010 and ADR-0017. Chunking follows AWS guidance, and the embedding model is the default that runs in eu-west-1.

No quantitative comparison was run on this side. Each of these choices has a proposed test in the evaluation section.

**If useful:** the converter failure is a functional observation: macros rendered to nothing. We did not score the HTML path against alternatives such as `atlas_doc_format` or `view`.

**Reference (not spoken):**
- Register: EVAL-03 (most choices rest on guidance, defaults, availability or judgement; only 2 have a quantitative comparison). Decision inventory, section 3 of the register.
- Likely question: "Why semantic chunking at 512?" AWS guidance (ADR-0021, D-128); not benchmarked; a change replaces the data source.
- Sources: docs/adr/0010, 0017, 0021; docs/decision-log.md D-126, D-149, D-211; docs/archive/adr/0015:38 (Titan V2 as the default).
-->

---
layout: default
---

<div class="sec">11 · Backstage integration</div>

# Key Retrieval and Generation Decisions

<p class="sub">Two answer-path choices were measured; the rest follow constraints or project decisions, or remain open.</p>

<table class="t dec">
<thead><tr><th style="width:24%">Decision</th><th style="width:34%">Choice</th><th>Basis</th></tr></thead>
<tbody>
<tr><td>Retrieval</td><td>Hybrid, up to 12 passages</td><td><span class="basis m">measured</span> hybrid on 25 cases; depth not tuned</td></tr>
<tr><td>Orchestration</td><td>A single retrieval pass</td><td><span class="basis c">project decision</span> D-142, D-148</td></tr>
<tr><td>Generation</td><td>Converse API, Claude Haiku 4.5</td><td><span class="basis c">constraint</span> hybrid search; EU availability</td></tr>
<tr><td>Safeguards</td><td>Denied topics removed</td><td><span class="basis m">measured</span> 4 of 18 fair questions blocked</td></tr>
<tr><td>Validation</td><td>Three checks; grounding at 0.7</td><td><span class="basis g">open</span> threshold not calibrated</td></tr>
<tr><td>API protection</td><td><span class="mono">none</span> or <span class="mono">secret-header</span></td><td><span class="basis g">open</span> default <span class="mono">none</span>; review pending</td></tr>
</tbody>
</table>

<style>.dec td { font-size: 19px; } .dec .basis { margin-right: 6px; }</style>

<!--
The question path has more evidence behind it, but still not much.

Two decisions were measured, both on development data. Hybrid retrieval was compared with semantic-only search on 25 sample cases from invented pages. And denied topics were removed after a trial in which they blocked 4 of 18 legitimate questions; that trial measured false blocks, not what the topics would have prevented.

The single retrieval pass is my decision, recorded with its reasons and an explicit condition to reopen it. The Converse API follows from a constraint: the managed retrieve-and-generate call cannot use hybrid search on S3 Vectors. The model, Claude Haiku 4.5, was chosen for availability in the EU, not by comparison.

Two items are open. The grounding threshold of 0.7 is provisional and uncalibrated. And the API protection mode: I kept mode none as the default, and as we saw, I am asking for that to be reviewed before company data.

Backstage uses these same retrieval and validation decisions on every request. What changes when a coding assistant asks the question?

**If useful:** both measurements are small and on invented pages; they guide defaults, they do not prove production quality. The validation chain itself is configured, not calibrated.

**Reference (not spoken):**
- Register: AI-01 (hybrid kept despite faithfulness 0.983), EVAL-04 (hit rate at 12 on 25 cases, not recall), SEC-01 (API mode).
- Sources: docs/decision-log.md D-45, D-142, D-148, D-155, D-180, D-203; ADR-0008; ADR-0019; ADR-0020.
-->
