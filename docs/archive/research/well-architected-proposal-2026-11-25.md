# Proposal: sign-in, cost and answer grading, checked against AWS Well-Architected (2026-11-25)

> **Closed: D-149, D-153 and D-155. Entra ID sign-in is shelved; the other proposals are built or declined.** This page is an archived record.

The owner asked (2026-11-25): check the proposals for tickets 73, 75 and 77 against AWS best practices and the
AWS Well-Architected Framework, then propose an architecture, with diagrams. This page is a dated record and a
proposal. Nothing is built, and no AWS resource changed. The owner decides.

**Follow-up 2026-11-26.** D-153 built the cost widget and shelved Entra sign-in. D-155 settled the judge.

**Method.** 3 research agents read the Well-Architected pillars and lenses (security, cost, operations), each with
the system facts and none of our proposals. The chief of staff checked the decisive quotes in the AWS docs and ran
read-only checks in dev. Background: [Evaluations input](agentcore-evaluations-input-2026-11-25.md),
[cost of 1 request](cost-per-request-2026-11-25.md), [Backstage auth](../../research/backstage-entra-m2m-auth-2026-11-25.md).

## The proposal on 1 page

| Area | Today | Proposed | Main Well-Architected reason |
|---|---|---|---|
| **Sign-in** (ticket 77) | Backstage sends 1 shared secret; the Lambda checks it | Backstage sends a short-lived Entra ID token; API Gateway checks it before the Lambda runs | Use temporary credentials (SEC02-BP02); reject bad requests at the gateway |
| **Cost** (ticket 75) | Budget, daily cap, kill switch; no cost per question | A dashboard widget: cost per answered question, from Bedrock token metrics | Cost per business outcome (COST02-BP02, FND06-BP05) |
| **Grading answers** (ticket 73) | Our own judge in `eval/judge.py` | Offline: a Bedrock RAG evaluation job on the golden set. Later: AgentCore Evaluations on live traffic | Evaluate against ground truth before each change (GENOPS01-BP01, GENPERF01-BP01) |

## Words used on this page

| Word | Meaning, in 1 sentence |
|---|---|
| **Request** | 1 question sent to our API, and everything that happens until the answer comes back. |
| **Trace** | The full record of 1 request, from start to end ("the big picture of what happens when a request is made", [OpenTelemetry](https://opentelemetry.io/docs/concepts/signals/traces/)). |
| **Span** | 1 timed step inside a trace, for example 1 model call: it has a name, a start time and an end time ("a unit of work or operation", same page). |
| **Retriever span** | The span for the step that fetches documents for the question (`gen_ai.retrieval` in the [OpenTelemetry GenAI conventions](https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/retrieval.md)). In our system that is the Knowledge Base search. |
| **Model token** | A small piece of text (about 4 characters) that the model reads or writes. Bedrock bills per model token. |
| **Sign-in token** | A short-lived, signed pass (a JWT) that proves who is calling. It is not a model token. |
| **Authorizer** | The check at API Gateway's door: it reads the sign-in token and lets the request in, or rejects it. |
| **Golden set** | Our approved test questions with known good sources (ticket 13). |
| **Judge** | A model that reads a question, an answer and its sources, and gives a score. |
| **Unit metric** | Cost divided by a count of useful results, for example "cost per answered question". |

A trace is a box of spans. 1 question in our system looks like this (times are an example):

```mermaid
flowchart TB
    subgraph trace["TRACE = 1 question, 6.2 s"]
        subgraph turn["SPAN: answer the question, 0.0 to 6.2 s"]
            r["SPAN: retriever<br/>search the Knowledge Base<br/>0.1 to 0.9 s"]
            m["SPAN: model call<br/>write the answer<br/>0.9 to 5.5 s"]
            g["SPAN: grounding check<br/>is the answer in the sources?<br/>5.5 to 6.1 s"]
            r --> m --> g
        end
    end
```

## 1. The proposed architecture

Green boxes are new. Grey boxes exist today. The numbers match the list under the picture.

```mermaid
flowchart TB
    EMP["Employee"] -->|"1 asks"| BS["Backstage backend"]
    BS -->|"2 gets a sign-in token"| ENTRA["Microsoft Entra ID"]
    BS -->|"3 question + token"| API
    HAR["Eval harness<br/>+ golden set"] -->|"A golden-set questions"| API
    subgraph aws["AWS account, eu-west-1"]
        API["API Gateway<br/>+ JWT authorizer"] -->|"4 token valid"| QL["Query Lambda"]
        QL -->|"5 cap"| DDB["DynamoDB<br/>daily cap"]
        QL -->|"6 retrieve, answer, check"| BR["Amazon Bedrock"]
        BR --> S3V["S3 Vectors"]
        QL -->|"7 audit record"| CW["CloudWatch"]
        BR -.->|"8 token counts"| CW
        CW --> DASH["Widget: cost per<br/>answered question"]
        BUD["Budgets + anomaly<br/>detection"] -.->|"9 kill switch"| QL
        RAGEVAL["Bedrock RAG<br/>evaluation job"] -->|"D scores"| S3E["S3: eval data<br/>and scores"]
    end
    HAR -->|"B dataset, C start"| RAGEVAL

    classDef new fill:#d9f2e3,stroke:#1e8e3e,color:#0b3d1f
    classDef old fill:#eef0f2,stroke:#8a929a,color:#1f2328
    class API,DASH,RAGEVAL,S3E,ENTRA new
    class EMP,BS,QL,DDB,BR,S3V,CW,BUD,HAR old
```

1. An employee asks a question in Backstage.
2. **New:** the Backstage backend asks **Microsoft Entra ID** for a sign-in token. It reuses the token for about 1 hour.
3. Backstage sends the question with the token to **Amazon API Gateway**.
4. **New:** the **JWT authorizer** checks the token's signature, issuer, audience, expiry and caller id. A bad token gets a 401 or 403, and the Lambda never runs.
5. The **query Lambda** checks the daily cap in **Amazon DynamoDB**.
6. **Amazon Bedrock** searches the Knowledge Base on **Amazon S3 Vectors**, writes the answer and runs the grounding check.
7. The Lambda writes 1 audit record to **Amazon CloudWatch** Logs.
8. Bedrock publishes the model token counts to CloudWatch every minute. **New:** a dashboard widget turns them into cost per answered question.
9. **AWS Budgets** and **Cost Anomaly Detection** alert, and the monthly budget trips the kill switch (exists today).

A to D. **New:** the eval harness sends the golden set to the dev API, saves the answers with their sources to an
S3 bucket, and starts a **Bedrock RAG evaluation job**. The job writes scores for retrieval and for the answer.

## 2. Flow: 1 question, with the new sign-in

```mermaid
sequenceDiagram
    autonumber
    participant B as Backstage
    participant E as Entra ID
    participant G as API Gateway
    participant L as Lambda
    participant BR as Bedrock
    participant C as CloudWatch

    opt no token yet, or it expires soon
        B->>E: ask for a token
        E-->>B: token, about 1 hour
    end
    B->>G: question + token
    alt token bad or expired
        G-->>B: 401 or 403, Lambda not run
    else token valid
        G->>L: question + caller id
        L->>BR: retrieve, answer, check
        BR-->>L: answer + sources
        L->>C: 1 audit record
        L-->>G: answer
        G-->>B: 200 answer + sources
    end
    BR--)C: token counts per minute
```

What changes for the Backstage team: the plugin gets an Entra token and sends it as `Authorization: Bearer`. It proves
itself to Entra ID with a certificate or a federated credential, not a stored password. The `x-rag-user` hash stays,
so a follow-up stays bound to its user (D-122).

## 3. Flow: grading answers

Offline means a fixed test set before a release or a model change. Online means sampling real traffic. AWS shows both
([Prescriptive Guidance](https://docs.aws.amazon.com/prescriptive-guidance/latest/gen-ai-lifecycle-operational-excellence/preprod-hardening.html)).

```mermaid
flowchart TB
    subgraph now["NOW: offline, before a release"]
        direction TB
        GS["1 Golden set<br/>questions + expected answers"] --> H["2 Eval harness asks<br/>the dev API"]
        H --> DS["3 Dataset in S3<br/>answer + cited passages"]
        DS --> J["4 Bedrock RAG<br/>evaluation job"]
        J --> SC["5 Scores<br/>retrieval and answer"]
        SC --> BAR{"6 Above<br/>the bars?"}
        BAR -->|"yes"| SHIP["Release"]
        BAR -->|"no"| FIX["Fix, run again"]
    end
    subgraph later["LATER: online, live sample"]
        direction TB
        LQ["Live question"] --> SP["Spans from<br/>the Lambda"]
        SP --> ACE["AgentCore Evaluations<br/>10 percent sample"]
        ACE --> CWR["Scores in<br/>CloudWatch"]
    end
```

Scores in step 5: retrieval gets context relevance and context coverage. The answer gets faithfulness, correctness,
completeness, citation precision and citation coverage. Each score runs from 0 to 1.

- **Now (offline).** A Bedrock RAG evaluation job takes "your own inference response data" and "skips the
  Knowledge-Base-invoke step" ([inference source](https://docs.aws.amazon.com/help-panel/bedrock/latest/console/hp-kb-evaluation-inference.html)).
  It needs no spans. It scores retrieval and the answer separately, including citation precision and citation coverage
  ([RAG evaluation](https://docs.aws.amazon.com/bedrock/latest/userguide/evaluation-kb.html)). Our `/query` response
  already returns each cited passage's text (`snippet`), which the dataset needs.
- **Later (online).** AgentCore Evaluations samples live sessions (default 10 percent). It needs spans from the
  Lambda, CloudWatch Transaction Search on, and a new store of questions in CloudWatch. Online scoring cannot use
  expected answers ([AWS blog](https://aws.amazon.com/blogs/machine-learning/evaluate-any-agent-framework-with-amazon-bedrock-agentcore-evaluations/)).
- **Already in production today.** The grounding check runs on every answer, and the dashboard shows the refusal
  rate. Thumbs feedback exists (GENOPS01-BP02).

## 4. Flow: seeing the cost

```mermaid
flowchart TB
    subgraph see["See the cost (new)"]
        direction TB
        BR["Bedrock: model tokens<br/>per minute"] --> MATH
        GR["Guardrails: text units<br/>per minute"] --> MATH
        PRICE["Unit prices<br/>from configuration"] --> MATH["Metric math<br/>tokens x price + units x price"]
        AUD["Audit records:<br/>answered questions"] --> W2
        MATH --> W1["Widget:<br/>cost per day"]
        MATH --> W2["Widget: cost per<br/>answered question"]
    end
    subgraph stop["Stop a runaway bill (today)"]
        direction TB
        CE["AWS billing data"] --> BUD["Budgets + Cost<br/>Anomaly Detection"]
        BUD -->|"alert"| OPS["Ops inbox"]
        BUD -->|"monthly budget hit"| KS["Kill switch"]
    end

    classDef new fill:#d9f2e3,stroke:#1e8e3e,color:#0b3d1f
    class MATH,PRICE,W1,W2 new
```

- **Proven exact in dev (2026-11-25).** For 2026-11-19 06:47 and 06:48 UTC, the CloudWatch `InputTokenCount` of our
  application inference profile was 8,322 and 8,171. The CloudTrail events of the same minutes add up to the same
  numbers, including the model calls inside `RetrieveAndGenerate`. So the widget sees every model token without
  storing any prompt.
- **What the audit record gets.** The exact units of our own calls: the grounding check's guardrail units and the
  judge's tokens.

## 5. The Well-Architected check

✓ meets · ◐ partly · ✗ gap. "Proposed" means after this proposal. The chief of staff re-read the quotes of
COST02-BP02, GENOPS02-BP02, the API Gateway whitepaper and the RAG evaluation pages; the research agents read the others.

| Best practice | What it asks | Today | Proposed | Note |
|---|---|---|---|---|
| SEC02-BP02 Use temporary credentials | "Use short-lived credentials for both human and machine access wherever a workload supports them" | ✗ static shared secret | ✓ 1-hour Entra token | Quote read by the research agent on the current framework page |
| SEC02-BP04 Central identity provider for users and machines | Service-to-service calls "authenticate through the same governed system" | ✗ | ✓ Entra ID | |
| SEC09-BP03 Authenticate network communications | Anti-pattern: "Teams build a custom authentication mechanism instead of using industry-standard protocols" | ◐ custom header | ✓ OAuth 2.0 and JWT | |
| Serverless Lens SEC 1, API keys | "API Gateway API Keys is not a security mechanism" | ◐ our header is the same kind of static key | ✓ | [Serverless Lens](https://docs.aws.amazon.com/wellarchitected/latest/serverless-applications-lens/identity-and-access-management.html) |
| Reject at the gateway | API Gateway "authorizes all requests based on your configured authorizers"; for the JWT authorizer, "API Gateway does not pass a rejected request to the integration" | ✗ the Lambda rejects | ✓ the authorizer rejects | [API Gateway security whitepaper](https://docs.aws.amazon.com/whitepapers/latest/security-overview-amazon-api-gateway/security-design-principles.html); [JWT authorizer](https://docs.aws.amazon.com/apigateway/latest/developerguide/rest-api-jwt-authorizer.html) (second quote: research agent) |
| SEC05-BP03 Inspection-based protection (AWS WAF) | A web application firewall in front of API Gateway | ✗ | ✗ not proposed | 1 known caller, stage throttle, daily cap. Owner may add it later |
| GENSEC01-BP04 Access monitoring | "log both name of the generative AI application and the end-user making the request" | ◐ user hash only | ✓ caller id from the token plus the user hash | |
| COST02-BP02 Unit metrics | "total workload cost divided by a count of business outcomes" | ✗ | ✓ cost per answered question | [COST02-BP02](https://docs.aws.amazon.com/wellarchitected/latest/framework/cost02-bp02.html) |
| COST02-BP03 Monitor cost proactively | "Budgets catch the overruns you can predict, and anomaly detection catches the ones you cannot." | ✓ Budgets; anomaly monitor if `anomalyMonitorArn` is set | ✓ | |
| GENOPS02-BP02 Monitor model metrics | "For Amazon Bedrock, enable model invocation logging" and track token counts | ◐ token metrics, no dashboard widget | ◐ widget yes, invocation logging **no** | Deliberate gap: the logs hold every prompt and answer before the guardrail. Owner decides |
| GENOPS01-BP01 Evaluate functional performance | Compare outputs "to the known ground truth values"; run when new models are available; "Integrate evaluation processes into CI/CD pipelines" | ◐ our own judge, golden set not approved | ✓ Bedrock RAG evaluation on the golden set | Needs ticket 13 |
| GENPERF01-BP01 Ground truth data set | New models are checked against "the current model's high bar" | ◐ draft only | ◐ until the owner approves the golden set | Ticket 13 |
| GENOPS01-BP02 User feedback | "as simple as thumbs up or thumbs down" | ✓ | ✓ plus a category (ticket 74) | |
| GENOPS03-BP02 Tracing for RAG workflows | Enable tracing; "Be mindful of any sensitive information that might be included in traces" | ✗ | ✗ now, ✓ later with online evaluation | Later: spans need a privacy plan first |
| RAIER01-BP03 Re-run evaluation on each update | "Establish version control for evaluation artifacts" | ◐ | ✓ datasets and scores in S3 and the repo | |

Quotes from the Generative AI Lens, the Responsible AI Lens and the framework pages: see Sources. AWS renumbered some
Well-Architected best practices in November 2026 (for example the cost practices moved to FND06, COST01 and COST02);
the ids above are from the pages read on 2026-11-25.

## 6. What changed since the earlier notes

1. **Grading: a new option (Bedrock RAG evaluation).** The earlier note planned AgentCore Evaluations for the offline
   golden-set run, with spans built by the harness. Bedrock RAG evaluation fits that run better: it is built for
   RAG, scores retrieval and the answer separately (owner idea of D-150), and needs no spans. AgentCore Evaluations
   fits the later online stage. This changes how D-149 is used, not whether: the owner decides.
2. **Cost: the widget is exact, not an estimate.** The CloudWatch token metrics of our application profile include
   the model calls inside `RetrieveAndGenerate` (checked against CloudTrail above). The earlier note left this open.
3. **Sign-in: unchanged.** The Well-Architected security practices support the JWT authorizer proposal.

## 7. Decisions for the owner

1. **Sign-in.** Make the Entra ID JWT authorizer the target mode, and keep `secret-header` until it runs in dev? This
   needs 2 Entra app registrations and an Entra admin.
2. **Cost.** Add the "cost per answered question" widget, and keep model invocation logging off (a deliberate gap
   against GENOPS02-BP02)?
3. **Grading offline.** Choose 1:
   - a. Bedrock RAG evaluation for the golden set (proposed); AgentCore Evaluations later, online.
   - b. AgentCore Evaluations only (D-149 as written), with spans built by the harness.
   - c. Both, side by side on 5 golden-set questions in the spike, then decide.
4. **AWS actions for the spikes** (each needs a yes): an S3 bucket and an IAM role for evaluation jobs; 1 RAG
   evaluation job in dev; for option b or c, `Evaluate` calls and 1 custom evaluator.

## Open items

- The judge models that a RAG evaluation job can use in eu-west-1, and the job's price `[VERIFY]` before the spike.
- Whether the REST JWT authorizer adds a charge `[VERIFY]`.
- The CloudWatch dimension names for guardrail text units per policy `[VERIFY]` at build time.

## Sources

All read 2026-11-25.

- Well-Architected Framework: SEC02-BP02 https://docs.aws.amazon.com/wellarchitected/latest/framework/sec02-bp02.html;
  SEC02-BP04 https://docs.aws.amazon.com/wellarchitected/latest/framework/sec02-bp04.html;
  SEC05-BP03 https://docs.aws.amazon.com/wellarchitected/latest/framework/sec05-bp03.html;
  SEC09-BP03 https://docs.aws.amazon.com/wellarchitected/latest/framework/sec09-bp03.html;
  FND06-BP05 https://docs.aws.amazon.com/wellarchitected/latest/framework/fnd06-bp05.html;
  COST02-BP02 and COST02-BP03 https://docs.aws.amazon.com/wellarchitected/latest/framework/cost02-bp02.html,
  https://docs.aws.amazon.com/wellarchitected/latest/framework/cost02-bp03.html;
  framework update https://aws.amazon.com/blogs/architecture/announcing-updates-to-the-aws-well-architected-framework-3/.
- Generative AI Lens: GENOPS01-BP01, GENOPS01-BP02, GENOPS02-BP02, GENOPS03-BP02, GENPERF01-BP01, GENSEC01-BP04 at
  https://docs.aws.amazon.com/wellarchitected/latest/generative-ai-lens/ (page names `genops01-bp01.html` and so on).
- Responsible AI Lens: RAIER01-BP03 https://docs.aws.amazon.com/wellarchitected/latest/responsible-ai-lens/raier01-bp03.html.
- API Gateway: JWT authorizer for REST APIs https://docs.aws.amazon.com/apigateway/latest/developerguide/rest-api-jwt-authorizer.html;
  what's new (2026-11) https://aws.amazon.com/about-aws/whats-new/2026/11/amazon-api-gateway-rest-jwt-authorizers/;
  security whitepaper https://docs.aws.amazon.com/whitepapers/latest/security-overview-amazon-api-gateway/security-design-principles.html.
- Bedrock RAG evaluation: https://docs.aws.amazon.com/bedrock/latest/userguide/evaluation-kb.html;
  https://docs.aws.amazon.com/bedrock/latest/userguide/knowledge-base-evaluation-create-ro.html;
  https://aws.amazon.com/blogs/machine-learning/evaluate-models-or-rag-systems-using-amazon-bedrock-evaluations-now-generally-available/.
- Bedrock monitoring: https://docs.aws.amazon.com/bedrock/latest/userguide/monitoring-runtime-metrics.html;
  invocation logs and privacy https://aws.amazon.com/blogs/security/implementing-least-privilege-access-for-amazon-bedrock/.
- OpenTelemetry: https://opentelemetry.io/docs/concepts/signals/traces/;
  https://github.com/open-telemetry/semantic-conventions-genai/blob/main/docs/gen-ai/retrieval.md.
- Dev account (read-only, eu-west-1): CloudWatch `GetMetricStatistics` (`AWS/Bedrock`, `ModelId=ka01og0398q6`,
  2026-11-19 06:45 to 06:51 UTC) and CloudTrail `LookupEvents` for the same minutes.
- Repo: `infra/constructs/observability-construct.ts` (dashboard), `infra/deployment-config.ts` (`anomalyMonitorArn`),
  `src/core/entities/entities.ts` (`ResponseCitation.snippet`), `eval/scoring.py`.
